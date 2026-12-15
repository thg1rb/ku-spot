package domain

import (
	"encoding/json"
	"errors"
	"math"
)

type SeverityFactors struct {
	SafetyRisk        int `json:"safetyRisk"`
	OperationalImpact int `json:"operationalImpact"`
	AffectedScope     int `json:"affectedScope"`
	Urgency           int `json:"urgency"`
}

type SeverityWeights struct {
	SafetyRisk        float64 `json:"safetyRisk"`
	OperationalImpact float64 `json:"operationalImpact"`
	AffectedScope     float64 `json:"affectedScope"`
	Urgency           float64 `json:"urgency"`
}

type SeverityThresholds struct {
	Medium   float64 `json:"medium"`
	High     float64 `json:"high"`
	Critical float64 `json:"critical"`
}

type FactorScoreGuide struct {
	Score0 string `json:"0,omitempty"`
	Score1 string `json:"1,omitempty"`
	Score2 string `json:"2,omitempty"`
	Score3 string `json:"3,omitempty"`
}

type SeverityFactorGuide struct {
	SafetyRisk        *FactorScoreGuide `json:"safetyRisk,omitempty"`
	OperationalImpact *FactorScoreGuide `json:"operationalImpact,omitempty"`
	AffectedScope     *FactorScoreGuide `json:"affectedScope,omitempty"`
	Urgency           *FactorScoreGuide `json:"urgency,omitempty"`
}

type SeverityPolicy struct {
	Weights                   SeverityWeights      `json:"weights"`
	Thresholds                SeverityThresholds   `json:"thresholds"`
	SafetyOverride            bool                 `json:"safetyOverride"`
	FactorGuide               *SeverityFactorGuide `json:"factorGuide,omitempty"`
	DepartmentMinConfidence   float64              `json:"departmentMinConfidence"`
	MaxRecommendedDepartments int                  `json:"maxRecommendedDepartments"`
}

type SeverityDetails struct {
	RiskScore               float64         `json:"riskScore"`
	Factors                 SeverityFactors `json:"factors"`
	SafetyOverrideTriggered bool            `json:"safetyOverrideTriggered"`
}

type SeverityScoringPolicy struct {
	Weights        SeverityWeights    `json:"weights"`
	Thresholds     SeverityThresholds `json:"thresholds"`
	SafetyOverride bool               `json:"safetyOverride"`
}

type SeverityAssessment struct {
	Level Severity `json:"-"`
	SeverityDetails
	Policy SeverityPolicy `json:"policy"`
}

func (a SeverityAssessment) ScoringPolicy() SeverityScoringPolicy {
	return SeverityScoringPolicy{
		Weights:        a.Policy.Weights,
		Thresholds:     a.Policy.Thresholds,
		SafetyOverride: a.Policy.SafetyOverride,
	}
}

func (a SeverityAssessment) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		SeverityDetails
		Policy SeverityScoringPolicy `json:"policy"`
	}{
		SeverityDetails: a.SeverityDetails,
		Policy:          a.ScoringPolicy(),
	})
}

func DefaultSeverityPolicy() SeverityPolicy {
	return SeverityPolicy{
		Weights:                   SeverityWeights{SafetyRisk: .40, OperationalImpact: .25, AffectedScope: .20, Urgency: .15},
		Thresholds:                SeverityThresholds{Medium: .80, High: 1.60, Critical: 2.35},
		SafetyOverride:            true,
		DepartmentMinConfidence:   0.45,
		MaxRecommendedDepartments: 3,
	}
}

func ComputeSeverity(factors SeverityFactors, policy SeverityPolicy) (SeverityAssessment, error) {
	values := [...]int{factors.SafetyRisk, factors.OperationalImpact, factors.AffectedScope, factors.Urgency}
	for _, v := range values {
		if v < 0 || v > 3 {
			return SeverityAssessment{}, errors.New("severity factors must be between 0 and 3")
		}
	}
	w := policy.Weights
	weights := [...]float64{w.SafetyRisk, w.OperationalImpact, w.AffectedScope, w.Urgency}
	var maxWeight float64
	for _, weight := range weights {
		if math.IsNaN(weight) || math.IsInf(weight, 0) || weight < 0 {
			return SeverityAssessment{}, errors.New("severity weights must be finite and nonnegative")
		}
		maxWeight = max(maxWeight, weight)
	}
	if maxWeight == 0 {
		return SeverityAssessment{}, errors.New("severity weights must have a positive sum")
	}
	t := policy.Thresholds
	if !(0 < t.Medium && t.Medium < t.High && t.High < t.Critical && t.Critical <= 3) {
		return SeverityAssessment{}, errors.New("invalid severity thresholds")
	}
	var weightedSum, total float64
	for i, weight := range weights {
		scaled := weight / maxWeight
		weightedSum += float64(scaled * float64(values[i]))
		total += scaled
	}
	score := math.RoundToEven(weightedSum/total*10000) / 10000
	override := policy.SafetyOverride && factors.SafetyRisk == 3
	level := Severity("LOW")
	switch {
	case override || score >= t.Critical:
		level = "CRITICAL"
	case score >= t.High:
		level = "HIGH"
	case score >= t.Medium:
		level = "MEDIUM"
	}
	return SeverityAssessment{
		Level:           level,
		SeverityDetails: SeverityDetails{RiskScore: score, Factors: factors, SafetyOverrideTriggered: override},
		Policy: SeverityPolicy{
			Weights:        policy.Weights,
			Thresholds:     policy.Thresholds,
			SafetyOverride: policy.SafetyOverride,
		},
	}, nil
}

func (t *Ticket) SetSeverity(assessment SeverityAssessment) {
	t.Severity = assessment.Level
	t.SeverityAssessment = assessment
}
