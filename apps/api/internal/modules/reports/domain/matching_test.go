package domain

import (
	"math"
	"testing"
)

func TestRankActiveTicketsLimitThresholdAndTieBreak(t *testing.T) {
	report := Report{Title: "Broken lamp"}
	pool := []ActiveTicketCandidate{
		{ID: "b", Title: "Lamp"},
		{ID: "low", Title: "Bench"},
		{ID: "a", Title: "Lamp"},
	}
	for _, tc := range []struct {
		limit int
		want  []string
	}{
		{limit: 0},
		{limit: -1},
		{limit: 1, want: []string{"a"}},
		{limit: 5, want: []string{"a", "b"}},
	} {
		got := RankActiveTickets(report, []string{"lamp"}, nil, pool, tc.limit)
		if got == nil || len(got) != len(tc.want) {
			t.Fatalf("limit %d: got %+v, want %v", tc.limit, got, tc.want)
		}
		for i, id := range tc.want {
			if got[i] != (SimilarCandidate{TicketID: id, Similarity: CandidateMinScore}) {
				t.Errorf("limit %d: got %+v at rank %d, want %s at threshold", tc.limit, got[i], i+1, id)
			}
		}
	}
}

func TestCosineSimilarity(t *testing.T) {
	base := &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{0.6, 0.8, 0.0}}
	same := &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{0.6, 0.8, 0.0}}
	ortho := &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{0.0, 0.0, 1.0}}
	neg := &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{-0.6, -0.8, 0.0}}
	wrongModel := &Embedding{Model: "other-model", Dimensions: 3, TextVersion: "v1", Values: []float64{0.6, 0.8, 0.0}}

	if got := CosineSimilarity(base, same); math.Abs(got-1.0) > 1e-6 {
		t.Fatalf("identical cosine = %f, want 1.0", got)
	}
	if got := CosineSimilarity(base, ortho); got != 0 {
		t.Fatalf("orthogonal cosine = %f, want 0", got)
	}
	if got := CosineSimilarity(base, neg); got != 0 {
		t.Fatalf("negative cosine = %f, want clamped 0", got)
	}
	if got := CosineSimilarity(base, wrongModel); got != 0 {
		t.Fatalf("mismatched model cosine = %f, want 0", got)
	}
	if got := CosineSimilarity(base, nil); got != 0 {
		t.Fatalf("nil embedding cosine = %f, want 0", got)
	}
}

func TestRescaleCosineRelevance(t *testing.T) {
	cases := []struct {
		cos  float64
		want float64
	}{
		{0.50, 0.0},
		{0.70, 0.0},
		{0.85, 0.5},
		{0.94, 0.8},
		{1.00, 1.0},
		{math.NaN(), 0.0},
	}
	for _, tc := range cases {
		if got := RescaleCosineRelevance(tc.cos); math.Abs(got-tc.want) > 1e-6 {
			t.Fatalf("RescaleCosineRelevance(%v) = %f, want %f", tc.cos, got, tc.want)
		}
	}
}

func floatPtr(v float64) *float64 { return &v }

func TestMatchActiveTicketsHybridScoringAndRanking(t *testing.T) {
	lat, lng := 13.847187, 100.571153
	locA := "loc-sr1"
	locB := "loc-far"
	rep := Report{
		Title:       "สายไฟเปลือยข้าง ศร.1",
		Description: "พบสายไฟเปลือยและตู้ควบคุมไฟเปิดอ้าข้างอาคารเรียนรวม 1",
		Location:    Location{ID: &locA, Lat: &lat, Lng: &lng},
	}
	repEmb := &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{1, 0, 0}}
	repKW := []string{"สายไฟเปลือย", "ตู้ไฟ", "ศร.1"}

	candidates := []ActiveTicketCandidate{
		{
			ID:         "tkt-low",
			Title:      "ม้านั่งไม้หัก ลานอนุสาวรีย์",
			Summary:    "พนักพิงม้านั่งหัก 2 แผ่น",
			LocationID: &locB,
			Lat:        floatPtr(13.842281), Lng: floatPtr(100.573087),
			Keywords:  []string{"ม้านั่ง", "ลานอนุสาวรีย์"},
			Embedding: &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{0, 1, 0}},
		},
		{
			ID:         "tkt-best",
			Title:      "ตู้ไฟชำรุดและสายไฟเปลือย ศร.1",
			Summary:    "ฝาตู้ควบคุมไฟเปิดอ้าและสายไฟเปลือยใกล้ทางเดิน",
			LocationID: &locA,
			Lat:        floatPtr(13.847190), Lng: floatPtr(100.571150),
			Keywords:  []string{"สายไฟเปลือย", "ตู้ไฟ", "ศร.1"},
			Embedding: &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{0.96, 0.28, 0}},
		},
		{
			ID:         "tkt-mid",
			Title:      "ไฟทางเดิน ศร.1 ดับ",
			Summary:    "หลอดไฟทางเดินใกล้ตู้ไฟ ศร.1 ดับ 2 ดวง",
			LocationID: &locA,
			Lat:        floatPtr(13.847300), Lng: floatPtr(100.571200),
			Keywords:  []string{"ไฟดับ", "ศร.1"},
			Embedding: &Embedding{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1", Values: []float64{0.90, math.Sqrt(1 - 0.90*0.90), 0}},
		},
	}

	outcome := MatchActiveTickets(rep, repKW, repEmb, candidates)
	if outcome.Decision != AIMatched {
		t.Fatalf("decision = %s, want MATCHED", outcome.Decision)
	}
	if outcome.CandidateTicketID == nil || *outcome.CandidateTicketID != "tkt-best" {
		t.Fatalf("candidate = %v, want tkt-best", outcome.CandidateTicketID)
	}
	if outcome.CandidateSimilarity == nil || *outcome.CandidateSimilarity < 90 {
		t.Fatalf("similarity = %v, want >= 90", outcome.CandidateSimilarity)
	}
	if len(outcome.SimilarCandidates) != 2 {
		t.Fatalf("similar count = %d, want 2 (low below 40%% filtered out): %+v", len(outcome.SimilarCandidates), outcome.SimilarCandidates)
	}
	if outcome.SimilarCandidates[0].TicketID != "tkt-best" || outcome.SimilarCandidates[1].TicketID != "tkt-mid" {
		t.Fatalf("unexpected ranking order: %+v", outcome.SimilarCandidates)
	}
}

func TestMatchActiveTicketsNoMatchBelowThreshold(t *testing.T) {
	lat, lng := 13.847187, 100.571153
	locA := "loc-sr1"
	rep := Report{
		Title:       "ท่อน้ำรั่ว",
		Description: "น้ำหยดจากเพดาน",
		Location:    Location{ID: &locA, Lat: &lat, Lng: &lng},
	}
	repEmb := &Embedding{Model: "gemini-embedding-001", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}}

	// Cosine 0.88 -> rescaled 0.60 (27%), keyword 0.50 (20%), location 1.0 (15%) => 62.0% (>= 40% shown, < 65% NO_MATCH).
	// Unrelated same-building issue with raw cosine 0.92 -> rescaled 0.7333 (33%), keyword 0 (0%), location 1.0 (15%) => 48.0% (NO_MATCH).
	outcome := MatchActiveTickets(rep, []string{"ท่อน้ำ", "เพดาน"}, repEmb, []ActiveTicketCandidate{
		{
			ID:         "tkt-moderate",
			Title:      "ท่อน้ำห้องน้ำ",
			Summary:    "ซ่อมบำรุง",
			LocationID: &locA,
			Lat:        &lat, Lng: &lng,
			Embedding: &Embedding{Model: "gemini-embedding-001", Dimensions: 2, TextVersion: "v1", Values: []float64{0.88, math.Sqrt(1 - 0.88*0.88)}},
		},
		{
			ID:         "tkt-unrelated-same-building",
			Title:      "เก้าอี้โรงอาหารชำรุด",
			Summary:    "ซ่อมเฟอร์นิเจอร์",
			LocationID: &locA,
			Lat:        &lat, Lng: &lng,
			Embedding: &Embedding{Model: "gemini-embedding-001", Dimensions: 2, TextVersion: "v1", Values: []float64{0.92, math.Sqrt(1 - 0.92*0.92)}},
		},
	})
	if outcome.Decision != AINoMatch {
		t.Fatalf("decision = %s, want NO_MATCH (score 62.0 < 65)", outcome.Decision)
	}
	if outcome.CandidateTicketID != nil || outcome.CandidateSimilarity != nil {
		t.Fatalf("NO_MATCH must not set candidate_ticket_id/similarity: %+v", outcome)
	}
	if len(outcome.SimilarCandidates) != 2 || outcome.SimilarCandidates[0].TicketID != "tkt-moderate" {
		t.Fatalf("moderate candidates (>= 40%%) should still be returned for reviewer reference: %+v", outcome.SimilarCandidates)
	}
}
