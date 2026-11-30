package application

import (
	"context"
	"errors"
	"math"
	"testing"
	"time"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

type mockEmbeddingStore struct {
	input   TicketEmbeddingInput
	active  bool
	err     error
	upsert  *TicketEmbedding
	upsertE error
}

func (m *mockEmbeddingStore) EmbeddingInput(ctx context.Context, ticketID string) (TicketEmbeddingInput, bool, error) {
	return m.input, m.active, m.err
}

func (m *mockEmbeddingStore) UpsertEmbedding(ctx context.Context, emb TicketEmbedding) error {
	m.upsert = &emb
	return m.upsertE
}

type mockTicketEmbedder struct {
	calls []TicketEmbeddingInput
	emb   report.Embedding
	err   error
}

func (m *mockTicketEmbedder) EmbedTicket(ctx context.Context, input TicketEmbeddingInput, summaryWeight, reportsWeight float64) (report.Embedding, error) {
	m.calls = append(m.calls, input)
	return m.emb, m.err
}

func TestSanitizeEmbedding(t *testing.T) {
	if got := sanitizeEmbedding(nil); got != nil {
		t.Fatalf("expected nil for nil input, got %v", got)
	}
	invalid := []report.Embedding{
		{Model: "", Dimensions: 3, TextVersion: "v1", Values: []float64{0.1, 0.2, 0.3}},
		{Model: "   ", Dimensions: 3, TextVersion: "v1", Values: []float64{0.1, 0.2, 0.3}},
		{Model: "m", Dimensions: 0, TextVersion: "v1", Values: []float64{}},
		{Model: "m", Dimensions: 32768, TextVersion: "v1", Values: make([]float64, 32768)},
		{Model: "m", Dimensions: 3, TextVersion: "", Values: []float64{0.1, 0.2, 0.3}},
		{Model: "m", Dimensions: 3, TextVersion: "   ", Values: []float64{0.1, 0.2, 0.3}},
		{Model: "m", Dimensions: 3, TextVersion: "v1", Values: []float64{0.1, 0.2}},
		{Model: "m", Dimensions: 3, TextVersion: "v1", Values: []float64{0.1, math.NaN(), 0.3}},
		{Model: "m", Dimensions: 3, TextVersion: "v1", Values: []float64{0.1, math.Inf(1), 0.3}},
	}
	for i, tc := range invalid {
		if got := sanitizeEmbedding(&tc); got != nil {
			t.Errorf("[%d] expected nil for invalid embedding, got %v", i, got)
		}
	}
	valid := report.Embedding{
		Model:       "  gemini-embedding-001  ",
		Dimensions:  3,
		TextVersion: "  v1  ",
		Values:      []float64{0.1, -0.2, 0.3},
	}
	got := sanitizeEmbedding(&valid)
	if got == nil {
		t.Fatal("expected valid embedding to be returned")
	}
	if got.Model != "gemini-embedding-001" || got.TextVersion != "v1" || got.Dimensions != 3 {
		t.Errorf("unexpected sanitized metadata: %+v", got)
	}
}

func TestEmbeddingUpdater(t *testing.T) {
	nowTime := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	now := func() time.Time { return nowTime }

	t.Run("skips inactive ticket", func(t *testing.T) {
		store := &mockEmbeddingStore{active: false}
		embedder := &mockTicketEmbedder{}
		updater := NewEmbeddingUpdater(store, embedder, now)
		updater.OnTicketEmbeddingChanged(context.Background(), "ticket-1")
		if len(embedder.calls) != 0 {
			t.Fatalf("expected no embedder calls for inactive ticket, got %d", len(embedder.calls))
		}
	})

	t.Run("truncates inputs and successfully upserts", func(t *testing.T) {
		store := &mockEmbeddingStore{
			active: true,
			input: TicketEmbeddingInput{
				TicketID:     "ticket-1",
				Title:        "   " + string(make([]rune, 300)) + "   ",
				Summary:      "   " + string(make([]rune, 5000)) + "   ",
				LocationName: "   " + string(make([]rune, 300)) + "   ",
				CategoryName: "   " + string(make([]rune, 200)) + "   ",
				Keywords:     []string{"lamp", "road"},
			},
		}
		embedder := &mockTicketEmbedder{
			emb: report.Embedding{
				Model:       "text-embedding",
				Dimensions:  2,
				TextVersion: "v1",
				Values:      []float64{0.5, 0.5},
			},
		}
		updater := NewEmbeddingUpdater(store, embedder, now)
		updater.OnTicketEmbeddingChanged(context.Background(), "ticket-1")
		if len(embedder.calls) != 1 {
			t.Fatalf("expected 1 embedder call, got %d", len(embedder.calls))
		}
		call := embedder.calls[0]
		if len([]rune(call.Title)) != maxTicketEmbedTitleRunes {
			t.Errorf("expected title truncated to %d, got %d", maxTicketEmbedTitleRunes, len([]rune(call.Title)))
		}
		if len([]rune(call.Summary)) != maxTicketEmbedDescRunes {
			t.Errorf("expected summary truncated to %d, got %d", maxTicketEmbedDescRunes, len([]rune(call.Summary)))
		}
		if len([]rune(call.LocationName)) != maxTicketEmbedLocRunes {
			t.Errorf("expected location truncated to %d, got %d", maxTicketEmbedLocRunes, len([]rune(call.LocationName)))
		}
		if len([]rune(call.CategoryName)) != maxTicketEmbedCatRunes {
			t.Errorf("expected category truncated to %d, got %d", maxTicketEmbedCatRunes, len([]rune(call.CategoryName)))
		}
		if store.upsert == nil {
			t.Fatal("expected upsert to be called")
		}
		if store.upsert.UpdatedAt != nowTime {
			t.Errorf("expected UpdatedAt %v, got %v", nowTime, store.upsert.UpdatedAt)
		}
	})

	t.Run("falls back to summary-only when blended embedding fails", func(t *testing.T) {
		store := &mockEmbeddingStore{
			active: true,
			input: TicketEmbeddingInput{
				TicketID:         "ticket-1",
				Title:            "Broken Pipe",
				Summary:          "Water leaking",
				ReportEmbeddings: [][]float64{{0.1, 0.2}},
				ReportEmbeddingMeta: &TicketEmbeddingIdentity{
					Model:       "old-model",
					Dimensions:  2,
					TextVersion: "v1",
				},
			},
		}
		callsCount := 0
		fallbackEmbedder := &struct {
			TicketEmbedder
		}{}
		updater := NewEmbeddingUpdater(store, fallbackEmbedder, now)
		_ = updater

		embedder := &mockTicketEmbedder{
			emb: report.Embedding{
				Model:       "new-model",
				Dimensions:  2,
				TextVersion: "v1",
				Values:      []float64{0.7, 0.7},
			},
		}
		updater2 := NewEmbeddingUpdater(store, embedder, now)
		embedderFunc := func(ctx context.Context, in TicketEmbeddingInput, sw, rw float64) (report.Embedding, error) {
			callsCount++
			if len(in.ReportEmbeddings) > 0 {
				return report.Embedding{}, errors.New("422 embedding space mismatch")
			}
			return embedder.emb, nil
		}
		fnEmbedder := customEmbedder{fn: embedderFunc}
		updater2.embedder = fnEmbedder

		updater2.OnTicketEmbeddingChanged(context.Background(), "ticket-1")
		if callsCount != 2 {
			t.Fatalf("expected 2 calls (initial + fallback), got %d", callsCount)
		}
		if store.upsert == nil {
			t.Fatal("expected successful upsert after fallback")
		}
		if store.upsert.Embedding.Model != "new-model" {
			t.Errorf("unexpected model: %s", store.upsert.Embedding.Model)
		}
	})
}

type customEmbedder struct {
	fn func(ctx context.Context, in TicketEmbeddingInput, sw, rw float64) (report.Embedding, error)
}

func (c customEmbedder) EmbedTicket(ctx context.Context, in TicketEmbeddingInput, sw, rw float64) (report.Embedding, error) {
	return c.fn(ctx, in, sw, rw)
}
