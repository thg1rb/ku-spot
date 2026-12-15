package domain

import (
	"errors"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

var (
	ErrInvalidPolicy  = errors.New("invalid severity policy")
	ErrInvalidPenalty = errors.New("underTriagePenalty must be between 1 and 10")
	ErrPolicyNotFound = errors.New("severity policy not found")
)

const (
	MaxSeverityWeight     = 1_000_000.0
	MinUnderTriagePenalty = 1.0
	MaxUnderTriagePenalty = 10.0
	DefaultPenalty        = 3.0
)

var SeverityLevels = [4]ticket.Severity{"LOW", "MEDIUM", "HIGH", "CRITICAL"}

type PolicyRecord struct {
	ID              string                `json:"id"`
	Version         int                   `json:"version"`
	IsActive        bool                  `json:"isActive"`
	Policy          ticket.SeverityPolicy `json:"policy"`
	Note            string                `json:"note,omitempty"`
	MetricsSnapshot *EvaluationMetrics    `json:"metricsSnapshot,omitempty"`
	CreatedBy       *string               `json:"createdBy,omitempty"`
	CreatedAt       time.Time             `json:"createdAt"`
}

type Sample struct {
	TicketID          string
	TicketNumber      string
	Title             string
	Factors           ticket.SeverityFactors
	ConfirmedSeverity ticket.Severity
	ConfirmedAt       time.Time
}

type ConfusionRow struct {
	Actual    ticket.Severity `json:"actual"`
	Predicted map[string]int  `json:"predicted"`
}

type EvaluationMetrics struct {
	TotalSamples             int            `json:"totalSamples"`
	ExactMatches             int            `json:"exactMatches"`
	Accuracy                 float64        `json:"accuracy"`
	SafetyWeightedScore      float64        `json:"safetyWeightedScore"`
	MacroF1                  float64        `json:"macroF1"`
	UnderTriageCount         int            `json:"underTriageCount"`
	CriticalUnderTriageCount int            `json:"criticalUnderTriageCount"`
	OverTriageCount          int            `json:"overTriageCount"`
	ConfusionMatrix          []ConfusionRow `json:"confusionMatrix"`
}

type SampleDiff struct {
	TicketNumber       string          `json:"ticketNumber"`
	Title              string          `json:"title"`
	ConfirmedSeverity  ticket.Severity `json:"confirmedSeverity"`
	BaselinePredicted  ticket.Severity `json:"baselinePredicted"`
	CandidatePredicted ticket.Severity `json:"candidatePredicted"`
	BaselineScore      float64         `json:"baselineScore"`
	CandidateScore     float64         `json:"candidateScore"`
}

type SimulationComparison struct {
	Baseline      ticket.SeverityPolicy `json:"baselinePolicy"`
	Candidate     ticket.SeverityPolicy `json:"candidatePolicy"`
	BaselineEval  EvaluationMetrics     `json:"baselineMetrics"`
	CandidateEval EvaluationMetrics     `json:"candidateMetrics"`
	ChangedCount  int                   `json:"changedCount"`
	SampleDiffs   []SampleDiff          `json:"sampleDiffs"`
}

func ValidatePolicy(policy ticket.SeverityPolicy) error {
	if err := validateWeights(policy.Weights); err != nil {
		return err
	}
	if err := validateThresholds(policy.Thresholds); err != nil {
		return err
	}
	if err := validateFactorGuide(policy.FactorGuide); err != nil {
		return err
	}
	return validateDepartmentRec(policy.DepartmentMinConfidence, policy.MaxRecommendedDepartments)
}

func validateWeights(w ticket.SeverityWeights) error {
	weights := [4]float64{w.SafetyRisk, w.OperationalImpact, w.AffectedScope, w.Urgency}
	sum := 0.0
	for _, v := range weights {
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > MaxSeverityWeight {
			return ErrInvalidPolicy
		}
		sum += v
	}
	if math.IsNaN(sum) || math.IsInf(sum, 0) || sum <= 0 {
		return ErrInvalidPolicy
	}
	return nil
}

func validateThresholds(t ticket.SeverityThresholds) error {
	for _, v := range [3]float64{t.Medium, t.High, t.Critical} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return ErrInvalidPolicy
		}
	}
	if !(0 < t.Medium && t.Medium < t.High && t.High < t.Critical && t.Critical <= 3.0) {
		return ErrInvalidPolicy
	}
	return nil
}

func validateFactorGuide(g *ticket.SeverityFactorGuide) error {
	if g == nil {
		return nil
	}
	for _, factor := range [4]*ticket.FactorScoreGuide{g.SafetyRisk, g.OperationalImpact, g.AffectedScope, g.Urgency} {
		if factor == nil {
			continue
		}
		for _, text := range [4]string{factor.Score0, factor.Score1, factor.Score2, factor.Score3} {
			if utf8.RuneCountInString(strings.TrimSpace(text)) > 400 {
				return ErrInvalidPolicy
			}
		}
	}
	return nil
}

func validateDepartmentRec(minConf float64, maxDepts int) error {
	if math.IsNaN(minConf) || math.IsInf(minConf, 0) || minConf < 0 || minConf > 1 {
		return ErrInvalidPolicy
	}
	if maxDepts < 1 || maxDepts > 10 {
		return ErrInvalidPolicy
	}
	return nil
}

func normalizeFactorScoreGuide(f *ticket.FactorScoreGuide) *ticket.FactorScoreGuide {
	if f == nil {
		return nil
	}
	clean := ticket.FactorScoreGuide{
		Score0: strings.TrimSpace(f.Score0),
		Score1: strings.TrimSpace(f.Score1),
		Score2: strings.TrimSpace(f.Score2),
		Score3: strings.TrimSpace(f.Score3),
	}
	if clean.Score0 == "" && clean.Score1 == "" && clean.Score2 == "" && clean.Score3 == "" {
		return nil
	}
	return &clean
}

func NormalizeFactorGuide(g *ticket.SeverityFactorGuide) *ticket.SeverityFactorGuide {
	if g == nil {
		return nil
	}
	clean := ticket.SeverityFactorGuide{
		SafetyRisk:        normalizeFactorScoreGuide(g.SafetyRisk),
		OperationalImpact: normalizeFactorScoreGuide(g.OperationalImpact),
		AffectedScope:     normalizeFactorScoreGuide(g.AffectedScope),
		Urgency:           normalizeFactorScoreGuide(g.Urgency),
	}
	if clean.SafetyRisk == nil && clean.OperationalImpact == nil && clean.AffectedScope == nil && clean.Urgency == nil {
		return nil
	}
	return &clean
}

func ResolvePenalty(penalty float64) (float64, error) {
	if penalty == 0 {
		return DefaultPenalty, nil
	}
	if math.IsNaN(penalty) || math.IsInf(penalty, 0) || penalty < MinUnderTriagePenalty || penalty > MaxUnderTriagePenalty {
		return 0, ErrInvalidPenalty
	}
	return penalty, nil
}

func NormalizeWeights(w ticket.SeverityWeights) ticket.SeverityWeights {
	sum := w.SafetyRisk + w.OperationalImpact + w.AffectedScope + w.Urgency
	if sum <= 0 {
		return ticket.DefaultSeverityPolicy().Weights
	}
	return ticket.SeverityWeights{
		SafetyRisk:        round4(w.SafetyRisk / sum),
		OperationalImpact: round4(w.OperationalImpact / sum),
		AffectedScope:     round4(w.AffectedScope / sum),
		Urgency:           round4(w.Urgency / sum),
	}
}

func severityRank(s ticket.Severity) int {
	switch s {
	case "LOW":
		return 0
	case "MEDIUM":
		return 1
	case "HIGH":
		return 2
	case "CRITICAL":
		return 3
	default:
		return 0
	}
}

func round4(v float64) float64 {
	return math.RoundToEven(v*10000) / 10000
}

func Evaluate(samples []Sample, policy ticket.SeverityPolicy, underTriagePenalty float64) (EvaluationMetrics, error) {
	if err := ValidatePolicy(policy); err != nil {
		return EvaluationMetrics{}, err
	}
	penalty, err := ResolvePenalty(underTriagePenalty)
	if err != nil {
		return EvaluationMetrics{}, err
	}
	underTriagePenalty = penalty
	var matrix [4][4]int
	var exact, under, criticalUnder, over int
	var weightedScoreSum, maxPossibleScore float64

	for _, s := range samples {
		res, err := ticket.ComputeSeverity(s.Factors, policy)
		if err != nil {
			return EvaluationMetrics{}, err
		}
		actualIdx := severityRank(s.ConfirmedSeverity)
		predIdx := severityRank(res.Level)
		matrix[actualIdx][predIdx]++

		itemWeight, earned, outcome := scoreOutcome(actualIdx, predIdx, underTriagePenalty)
		maxPossibleScore += itemWeight
		weightedScoreSum += earned
		switch outcome {
		case 0:
			exact++
		case 1:
			over++
		case -1:
			under++
			if actualIdx == 3 {
				criticalUnder++
			}
		}
	}

	n := len(samples)
	acc, weighted := 0.0, 0.0
	if n > 0 {
		acc = round4(float64(exact) / float64(n))
	}
	if maxPossibleScore > 0 {
		weighted = round4(weightedScoreSum / maxPossibleScore)
	}

	return EvaluationMetrics{
		TotalSamples:             n,
		ExactMatches:             exact,
		Accuracy:                 acc,
		SafetyWeightedScore:      weighted,
		MacroF1:                  computeMacroF1(matrix),
		UnderTriageCount:         under,
		CriticalUnderTriageCount: criticalUnder,
		OverTriageCount:          over,
		ConfusionMatrix:          buildConfusionMatrix(matrix),
	}, nil
}

func scoreOutcome(actualIdx, predIdx int, underTriagePenalty float64) (itemWeight, earned float64, outcome int) {
	itemWeight = 1.0
	switch actualIdx {
	case 3:
		itemWeight = underTriagePenalty
	case 2:
		itemWeight = 1.0 + (underTriagePenalty-1.0)*0.5
	}
	switch {
	case predIdx == actualIdx:
		return itemWeight, itemWeight, 0
	case predIdx > actualIdx:
		if predIdx-actualIdx == 1 {
			return itemWeight, itemWeight * 0.65, 1
		}
		return itemWeight, itemWeight * 0.25, 1
	default:
		if actualIdx-predIdx == 1 {
			return itemWeight, 0.2, -1
		}
		return itemWeight, 0, -1
	}
}

func buildConfusionMatrix(matrix [4][4]int) []ConfusionRow {
	confusion := make([]ConfusionRow, 4)
	for i, actual := range SeverityLevels {
		predMap := make(map[string]int, 4)
		for j, pred := range SeverityLevels {
			predMap[string(pred)] = matrix[i][j]
		}
		confusion[i] = ConfusionRow{Actual: actual, Predicted: predMap}
	}
	return confusion
}

func computeMacroF1(matrix [4][4]int) float64 {
	sumF1 := 0.0
	activeClasses := 0
	for c := range 4 {
		tp := matrix[c][c]
		fp := 0
		fn := 0
		support := 0
		for i := range 4 {
			support += matrix[c][i]
			if i != c {
				fp += matrix[i][c]
				fn += matrix[c][i]
			}
		}
		if support == 0 && fp == 0 {
			continue
		}
		activeClasses++
		denom := 2*tp + fp + fn
		if denom > 0 {
			sumF1 += float64(2*tp) / float64(denom)
		}
	}
	if activeClasses == 0 {
		return 0
	}
	return round4(sumF1 / float64(activeClasses))
}

func ComparePolicies(samples []Sample, baseline, candidate ticket.SeverityPolicy, underTriagePenalty float64) (SimulationComparison, error) {
	baseEval, err := Evaluate(samples, baseline, underTriagePenalty)
	if err != nil {
		return SimulationComparison{}, err
	}
	candEval, err := Evaluate(samples, candidate, underTriagePenalty)
	if err != nil {
		return SimulationComparison{}, err
	}
	diffs := make([]SampleDiff, 0)
	changed := 0
	for _, s := range samples {
		bRes, err := ticket.ComputeSeverity(s.Factors, baseline)
		if err != nil {
			return SimulationComparison{}, err
		}
		cRes, err := ticket.ComputeSeverity(s.Factors, candidate)
		if err != nil {
			return SimulationComparison{}, err
		}
		if bRes.Level != cRes.Level {
			changed++
			if len(diffs) < 25 {
				diffs = append(diffs, SampleDiff{
					TicketNumber:       s.TicketNumber,
					Title:              s.Title,
					ConfirmedSeverity:  s.ConfirmedSeverity,
					BaselinePredicted:  bRes.Level,
					CandidatePredicted: cRes.Level,
					BaselineScore:      bRes.RiskScore,
					CandidateScore:     cRes.RiskScore,
				})
			}
		}
	}
	return SimulationComparison{
		Baseline:      baseline,
		Candidate:     candidate,
		BaselineEval:  baseEval,
		CandidateEval: candEval,
		ChangedCount:  changed,
		SampleDiffs:   diffs,
	}, nil
}
