package postgres

import (
	"encoding/json"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"gorm.io/gorm"
)

// SeveritySnapshot maps the shared Ticket columns for operational projections.
type SeveritySnapshot struct {
	SafetyRisk, OperationalImpact, AffectedScope, Urgency int
	RiskScore                                             float64
	SafetyOverrideTriggered                               bool
	SeverityPolicySnapshot                                domain.SeverityPolicy `gorm:"serializer:json"`
}

func (row SeveritySnapshot) Assessment(level domain.Severity) domain.SeverityAssessment {
	return domain.SeverityAssessment{
		Level: level,
		SeverityDetails: domain.SeverityDetails{
			RiskScore: row.RiskScore,
			Factors: domain.SeverityFactors{
				SafetyRisk: row.SafetyRisk, OperationalImpact: row.OperationalImpact,
				AffectedScope: row.AffectedScope, Urgency: row.Urgency,
			},
			SafetyOverrideTriggered: row.SafetyOverrideTriggered,
		},
		Policy: row.SeverityPolicySnapshot,
	}
}

func addSeveritySnapshot(values map[string]any, assessment domain.SeverityAssessment) error {
	policy, err := json.Marshal(assessment.ScoringPolicy())
	if err != nil {
		return err
	}
	values["safety_risk"] = assessment.Factors.SafetyRisk
	values["operational_impact"] = assessment.Factors.OperationalImpact
	values["affected_scope"] = assessment.Factors.AffectedScope
	values["urgency"] = assessment.Factors.Urgency
	values["risk_score"] = assessment.RiskScore
	values["safety_override_triggered"] = assessment.SafetyOverrideTriggered
	values["severity_policy_snapshot"] = gorm.Expr("?::jsonb", string(policy))
	return nil
}
