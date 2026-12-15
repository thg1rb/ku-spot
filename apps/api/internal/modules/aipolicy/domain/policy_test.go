package domain

import (
	"errors"
	"strings"
	"testing"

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
		{"factor_guide_over_400_runes", func(p *ticket.SeverityPolicy) {
			p.FactorGuide = &ticket.SeverityFactorGuide{
				SafetyRisk: &ticket.FactorScoreGuide{Score3: strings.Repeat("ก", 401)},
			}
		}},
		{"dept_confidence_over_1", func(p *ticket.SeverityPolicy) {
			p.DepartmentMinConfidence = 1.05
		}},
		{"dept_confidence_negative", func(p *ticket.SeverityPolicy) {
			p.DepartmentMinConfidence = -0.1
		}},
		{"max_depts_zero", func(p *ticket.SeverityPolicy) {
			p.MaxRecommendedDepartments = 0
		}},
		{"max_depts_over_10", func(p *ticket.SeverityPolicy) {
			p.MaxRecommendedDepartments = 11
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

func TestEvaluatePenaltyBounds(t *testing.T) {
	if _, err := Evaluate(nil, ticket.DefaultSeverityPolicy(), 0.5); !errors.Is(err, ErrInvalidPenalty) {
		t.Fatalf("expected ErrInvalidPenalty for <1 penalty, got %v", err)
	}
}

func TestNormalizeFactorGuide(t *testing.T) {
	if got := NormalizeFactorGuide(&ticket.SeverityFactorGuide{
		SafetyRisk: &ticket.FactorScoreGuide{Score0: "  ", Score1: "\t"},
	}); got != nil {
		t.Fatalf("expected nil for empty factor guide, got %#v", got)
	}
	got := NormalizeFactorGuide(&ticket.SeverityFactorGuide{
		OperationalImpact: &ticket.FactorScoreGuide{Score2: "  Main building  "},
	})
	if got == nil || got.OperationalImpact == nil || got.OperationalImpact.Score2 != "Main building" {
		t.Fatalf("expected trimmed factor guide, got %#v", got)
	}
}
