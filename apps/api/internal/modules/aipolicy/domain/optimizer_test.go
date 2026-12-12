package domain

import (
	"errors"
	"testing"
	"time"

	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

func TestValidatePolicy(t *testing.T) {
	valid := ticket.DefaultSeverityPolicy()
	if err := ValidatePolicy(valid); err != nil {
		t.Fatalf("expected valid default policy, got %v", err)
	}

	invalidCases := []struct {
		name   string
		mutate func(*ticket.SeverityPolicy)
	}{
		{"zero_sum_weights", func(p *ticket.SeverityPolicy) {
			p.Weights = ticket.SeverityWeights{}
		}},
		{"negative_weight", func(p *ticket.SeverityPolicy) {
			p.Weights.Urgency = -0.1
		}},
		{"threshold_order", func(p *ticket.SeverityPolicy) {
			p.Thresholds.High = p.Thresholds.Medium
		}},
		{"critical_over_3", func(p *ticket.SeverityPolicy) {
			p.Thresholds.Critical = 3.1
		}},
		{"weight_over_max", func(p *ticket.SeverityPolicy) {
			p.Weights.SafetyRisk = 1_000_001
		}},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			p := valid
			tc.mutate(&p)
			if err := ValidatePolicy(p); !errors.Is(err, ErrInvalidPolicy) {
				t.Fatalf("expected ErrInvalidPolicy, got %v", err)
			}
		})
	}
}

func TestOptimizeRequiresMinimumSamples(t *testing.T) {
	samples := make([]Sample, 9)
	_, err := Optimize(samples, ticket.DefaultSeverityPolicy(), 3.0)
	if !errors.Is(err, ErrInsufficientSamples) {
		t.Fatalf("expected ErrInsufficientSamples, got %v", err)
	}
	if _, err := Evaluate(nil, ticket.DefaultSeverityPolicy(), 0.5); !errors.Is(err, ErrInvalidPenalty) {
		t.Fatalf("expected ErrInvalidPenalty for <1 penalty, got %v", err)
	}
}

func TestOptimizeImprovesAlignmentChronologically(t *testing.T) {
	// Construct 20 samples where Reviewer consistently weights OperationalImpact
	// heavily and uses lower thresholds than the default policy.
	targetPolicy := ticket.SeverityPolicy{
		Weights:        ticket.SeverityWeights{SafetyRisk: 0.10, OperationalImpact: 0.60, AffectedScope: 0.20, Urgency: 0.10},
		Thresholds:     ticket.SeverityThresholds{Medium: 0.60, High: 1.35, Critical: 2.10},
		SafetyOverride: false,
	}

	baseTime := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	factorsList := []ticket.SeverityFactors{
		{SafetyRisk: 0, OperationalImpact: 2, AffectedScope: 1, Urgency: 1},
		{SafetyRisk: 1, OperationalImpact: 3, AffectedScope: 2, Urgency: 1},
		{SafetyRisk: 3, OperationalImpact: 0, AffectedScope: 0, Urgency: 0},
		{SafetyRisk: 0, OperationalImpact: 1, AffectedScope: 0, Urgency: 0},
		{SafetyRisk: 0, OperationalImpact: 3, AffectedScope: 3, Urgency: 2},
		{SafetyRisk: 1, OperationalImpact: 2, AffectedScope: 1, Urgency: 1},
		{SafetyRisk: 0, OperationalImpact: 0, AffectedScope: 1, Urgency: 0},
		{SafetyRisk: 2, OperationalImpact: 3, AffectedScope: 2, Urgency: 2},
		{SafetyRisk: 0, OperationalImpact: 2, AffectedScope: 2, Urgency: 0},
		{SafetyRisk: 1, OperationalImpact: 1, AffectedScope: 1, Urgency: 1},
	}

	samples := make([]Sample, 0, 20)
	for i := range 20 {
		f := factorsList[i%len(factorsList)]
		assessed, err := ticket.ComputeSeverity(f, targetPolicy)
		if err != nil {
			t.Fatalf("ComputeSeverity failed: %v", err)
		}
		samples = append(samples, Sample{
			TicketID:          string(rune('a' + i)),
			TicketNumber:      "TKT-2026-000" + string(rune('a'+i)),
			Title:             "Synthetic sample",
			Factors:           f,
			ConfirmedSeverity: assessed.Level,
			ConfirmedAt:       baseTime.Add(time.Duration(i) * time.Hour),
		})
	}

	res, err := Optimize(samples, ticket.DefaultSeverityPolicy(), 3.0)
	if err != nil {
		t.Fatalf("Optimize failed: %v", err)
	}
	if res.TrainSamples != 14 || res.ValidationSamples != 6 {
		t.Fatalf("expected 14/6 70-30 split, got %d/%d", res.TrainSamples, res.ValidationSamples)
	}
	if res.TrainRecommended.SafetyWeightedScore < res.TrainBaseline.SafetyWeightedScore {
		t.Fatalf("expected train score >= baseline: got %v < %v", res.TrainRecommended.SafetyWeightedScore, res.TrainBaseline.SafetyWeightedScore)
	}
	if res.ValRecommended.Accuracy <= res.ValBaseline.Accuracy {
		t.Fatalf("expected validation accuracy improvement: got %v <= %v", res.ValRecommended.Accuracy, res.ValBaseline.Accuracy)
	}
}
