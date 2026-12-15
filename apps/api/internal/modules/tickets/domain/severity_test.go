package domain

import (
	"encoding/json"
	"os"
	"testing"
)

func TestCampusSeverityParity(t *testing.T) {
	data, err := os.ReadFile("../../../../../../contracts/testdata/campus-severity.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		SeverityDetails
		Level Severity
	}
	if err := json.Unmarshal(data, &cases); err != nil || len(cases) != 256 {
		t.Fatalf("invalid Campus Default fixture: %d cases, %v", len(cases), err)
	}
	seen := map[SeverityFactors]bool{}
	for _, want := range cases {
		got, err := ComputeSeverity(want.Factors, DefaultSeverityPolicy())
		if err != nil || got.Level != want.Level || got.SeverityDetails != want.SeverityDetails || seen[want.Factors] {
			t.Errorf("factors %+v: got %+v (%v), want %+v", want.Factors, got, err, want)
		}
		seen[want.Factors] = true
	}
}

func TestSeverityRoundHalfEven(t *testing.T) {
	policy := DefaultSeverityPolicy()
	policy.Weights = SeverityWeights{SafetyRisk: 1, OperationalImpact: 31}
	for factor, want := range map[int]float64{1: .0312, 3: .0938} {
		got, err := ComputeSeverity(SeverityFactors{SafetyRisk: factor}, policy)
		if err != nil || got.RiskScore != want {
			t.Errorf("factor %d: got %v (%v), want %v", factor, got.RiskScore, err, want)
		}
	}
}

func TestSeverityAssessmentOmitsNonScoringPolicyFields(t *testing.T) {
	policy := DefaultSeverityPolicy()
	policy.FactorGuide = &SeverityFactorGuide{
		SafetyRisk: &FactorScoreGuide{Score3: "Immediate electrical fire risk"},
	}
	assessment, err := ComputeSeverity(SeverityFactors{SafetyRisk: 3}, policy)
	if err != nil {
		t.Fatalf("ComputeSeverity: %v", err)
	}
	if assessment.Policy.FactorGuide != nil || assessment.Policy.DepartmentMinConfidence != 0 || assessment.Policy.MaxRecommendedDepartments != 0 {
		t.Fatalf("expected non-scoring fields stripped from SeverityAssessment.Policy, got %+v", assessment.Policy)
	}
	raw, err := json.Marshal(assessment)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	var decoded struct {
		Policy map[string]any `json:"policy"`
	}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if len(decoded.Policy) != 3 {
		t.Fatalf("expected strictly 3 keys in serialized policy, got %#v", decoded.Policy)
	}
	for _, key := range []string{"weights", "thresholds", "safetyOverride"} {
		if _, ok := decoded.Policy[key]; !ok {
			t.Fatalf("missing %q in serialized policy: %#v", key, decoded.Policy)
		}
	}
}
