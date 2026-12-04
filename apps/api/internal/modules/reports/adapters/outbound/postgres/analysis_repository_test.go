package postgres

import (
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

func TestAnalysisRowEmbedding(t *testing.T) {
	textVersion := "v1"
	for _, tc := range []struct {
		name       string
		model      string
		dimensions int
		values     string
		valid      bool
	}{
		{name: "valid", model: "test", dimensions: 2, values: "[1,0]", valid: true},
		{name: "blank model", model: " ", dimensions: 2, values: "[1,0]"},
		{name: "zero dimensions", model: "test", values: "[]"},
		{name: "mismatch", model: "test", dimensions: 2, values: "[1]"},
		{name: "undecodable", model: "test", dimensions: 2, values: `[1,"NaN"]`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			row := analysisRow{
				Status:               domain.AICompleted,
				Keywords:             []byte(`["lamp"]`),
				EmbeddingModel:       &tc.model,
				EmbeddingDimensions:  &tc.dimensions,
				EmbeddingTextVersion: &textVersion,
				EmbeddingValues:      []byte(tc.values),
			}
			run, err := row.toDomain()
			if err != nil {
				t.Fatal(err)
			}
			if (run.Embedding != nil) != tc.valid || run.Embedding.Valid() != tc.valid {
				t.Fatalf("embedding = %+v, want valid = %t", run.Embedding, tc.valid)
			}
			if run.Status != domain.AICompleted || len(run.Keywords) != 1 || run.Keywords[0] != "lamp" {
				t.Fatalf("unexpected analysis: %+v", run)
			}
		})
	}
}
