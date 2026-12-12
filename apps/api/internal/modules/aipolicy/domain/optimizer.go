package domain

import (
	"math"
	"sort"

	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

const MinOptimizeSamples = 10

type OptimizationResult struct {
	TrainSamples      int                   `json:"trainSamples"`
	ValidationSamples int                   `json:"validationSamples"`
	RecommendedPolicy ticket.SeverityPolicy `json:"recommendedPolicy"`
	TrainBaseline     EvaluationMetrics     `json:"trainBaseline"`
	TrainRecommended  EvaluationMetrics     `json:"trainRecommended"`
	ValBaseline       EvaluationMetrics     `json:"validationBaseline"`
	ValRecommended    EvaluationMetrics     `json:"validationRecommended"`
	AllComparison     SimulationComparison  `json:"allComparison"`
}

// Optimize performs a deterministic chronological 70/30 train/validation search
// over bounded factor weights, thresholds, and safety_override to maximize
// safety-weighted alignment with Reviewer-confirmed Ticket severities.
func Optimize(samples []Sample, baseline ticket.SeverityPolicy, underTriagePenalty float64) (OptimizationResult, error) {
	if len(samples) < MinOptimizeSamples {
		return OptimizationResult{}, ErrInsufficientSamples
	}
	penalty, err := ResolvePenalty(underTriagePenalty)
	if err != nil {
		return OptimizationResult{}, err
	}
	underTriagePenalty = penalty
	ordered, train, val := chronologicalSplit(samples)
	bestPolicy, bestEval, err := searchBestPolicy(train, baseline, underTriagePenalty)
	if err != nil {
		return OptimizationResult{}, err
	}

	trainBase, err := Evaluate(train, baseline, underTriagePenalty)
	if err != nil {
		return OptimizationResult{}, err
	}
	valBase, err := Evaluate(val, baseline, underTriagePenalty)
	if err != nil {
		return OptimizationResult{}, err
	}
	valBest, err := Evaluate(val, bestPolicy, underTriagePenalty)
	if err != nil {
		return OptimizationResult{}, err
	}
	allComp, err := ComparePolicies(ordered, baseline, bestPolicy, underTriagePenalty)
	if err != nil {
		return OptimizationResult{}, err
	}

	return OptimizationResult{
		TrainSamples:      len(train),
		ValidationSamples: len(val),
		RecommendedPolicy: bestPolicy,
		TrainBaseline:     trainBase,
		TrainRecommended:  bestEval,
		ValBaseline:       valBase,
		ValRecommended:    valBest,
		AllComparison:     allComp,
	}, nil
}

func chronologicalSplit(samples []Sample) (ordered, train, val []Sample) {
	ordered = make([]Sample, len(samples))
	copy(ordered, samples)
	sort.SliceStable(ordered, func(i, j int) bool {
		if ordered[i].ConfirmedAt.Equal(ordered[j].ConfirmedAt) {
			return ordered[i].TicketID < ordered[j].TicketID
		}
		return ordered[i].ConfirmedAt.Before(ordered[j].ConfirmedAt)
	})
	splitIdx := int(math.Round(float64(len(ordered)) * 0.7))
	if splitIdx < 7 {
		splitIdx = 7
	}
	if len(ordered)-splitIdx < 3 {
		splitIdx = len(ordered) - 3
	}
	return ordered, ordered[:splitIdx], ordered[splitIdx:]
}

func searchBestPolicy(train []Sample, baseline ticket.SeverityPolicy, underTriagePenalty float64) (ticket.SeverityPolicy, EvaluationMetrics, error) {
	weightCandidates := buildWeightCandidates(baseline.Weights)
	thresholdCandidates := buildThresholdCandidates(baseline.Thresholds)
	bestPolicy := baseline
	bestEval, err := Evaluate(train, baseline, underTriagePenalty)
	if err != nil {
		return ticket.SeverityPolicy{}, EvaluationMetrics{}, err
	}
	for _, w := range weightCandidates {
		for _, t := range thresholdCandidates {
			for _, ov := range [2]bool{true, false} {
				cand := ticket.SeverityPolicy{Weights: w, Thresholds: t, SafetyOverride: ov}
				ev, err := Evaluate(train, cand, underTriagePenalty)
				if err == nil && isBetterCandidate(ev, cand, bestEval, bestPolicy, baseline) {
					bestPolicy = cand
					bestEval = ev
				}
			}
		}
	}
	return bestPolicy, bestEval, nil
}

func isBetterCandidate(ev EvaluationMetrics, cand EvaluationMetricsPolicy, bestEv EvaluationMetrics, bestCand, baseline ticket.SeverityPolicy) bool {
	if ev.SafetyWeightedScore != bestEv.SafetyWeightedScore {
		return ev.SafetyWeightedScore > bestEv.SafetyWeightedScore
	}
	if ev.MacroF1 != bestEv.MacroF1 {
		return ev.MacroF1 > bestEv.MacroF1
	}
	if ev.Accuracy != bestEv.Accuracy {
		return ev.Accuracy > bestEv.Accuracy
	}
	if cand.SafetyOverride != bestCand.SafetyOverride {
		return cand.SafetyOverride
	}
	return policyDistance(cand, baseline) < policyDistance(bestCand, baseline)
}

type EvaluationMetricsPolicy = ticket.SeverityPolicy

func policyDistance(a, b ticket.SeverityPolicy) float64 {
	return math.Abs(a.Weights.SafetyRisk-b.Weights.SafetyRisk) +
		math.Abs(a.Weights.OperationalImpact-b.Weights.OperationalImpact) +
		math.Abs(a.Weights.AffectedScope-b.Weights.AffectedScope) +
		math.Abs(a.Weights.Urgency-b.Weights.Urgency) +
		math.Abs(a.Thresholds.Medium-b.Thresholds.Medium) +
		math.Abs(a.Thresholds.High-b.Thresholds.High) +
		math.Abs(a.Thresholds.Critical-b.Thresholds.Critical)
}

func buildWeightCandidates(baseline ticket.SeverityWeights) []ticket.SeverityWeights {
	candidates := []ticket.SeverityWeights{
		NormalizeWeights(baseline),
		{SafetyRisk: 0.25, OperationalImpact: 0.25, AffectedScope: 0.25, Urgency: 0.25},
	}
	// Deterministic simplex sweep with step 0.10 (with non-negative weights summing to 1.0)
	steps := []float64{0.10, 0.20, 0.30, 0.40, 0.50, 0.60}
	for _, s := range steps {
		for _, o := range steps {
			for _, a := range steps {
				u := round4(1.0 - s - o - a)
				if u < 0.05 || u > 0.60 {
					continue
				}
				candidates = append(candidates, ticket.SeverityWeights{
					SafetyRisk:        s,
					OperationalImpact: o,
					AffectedScope:     a,
					Urgency:           u,
				})
			}
		}
	}
	return candidates
}

func buildThresholdCandidates(baseline ticket.SeverityThresholds) []ticket.SeverityThresholds {
	candidates := []ticket.SeverityThresholds{baseline}
	mediums := []float64{0.60, 0.75, 0.80, 0.95, 1.10}
	highs := []float64{1.35, 1.50, 1.60, 1.75, 1.95}
	criticals := []float64{2.10, 2.25, 2.35, 2.50, 2.70}
	for _, m := range mediums {
		for _, h := range highs {
			if h <= m+0.25 {
				continue
			}
			for _, c := range criticals {
				if c <= h+0.25 || c > 3.0 {
					continue
				}
				candidates = append(candidates, ticket.SeverityThresholds{
					Medium:   m,
					High:     h,
					Critical: c,
				})
			}
		}
	}
	return candidates
}
