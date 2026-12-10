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
