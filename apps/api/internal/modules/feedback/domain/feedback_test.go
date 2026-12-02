package domain_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
)

func strPtr(s string) *string { return &s }

func TestInputNormalizedAndValid(t *testing.T) {
	validRatings := domain.Ratings{Speed: domain.Satisfied, Quality: domain.Satisfied, Communication: domain.Satisfied, Overall: domain.Dissatisfied}

	t.Run("whitespace-only comment normalizes to nil", func(t *testing.T) {
		in := domain.Input{Ratings: validRatings, Comment: strPtr("  \t\n  ")}.Normalized()
		if in.Comment != nil {
			t.Fatalf("expected nil comment, got %q", *in.Comment)
		}
		if !in.Valid() {
			t.Fatal("expected normalized input to be valid")
		}
	})

	t.Run("surrounding whitespace is trimmed", func(t *testing.T) {
		in := domain.Input{Ratings: validRatings, Comment: strPtr("  Fixed quickly  \n")}.Normalized()
		if in.Comment == nil || *in.Comment != "Fixed quickly" {
			t.Fatalf("expected trimmed comment, got %v", in.Comment)
		}
		if !in.Valid() {
			t.Fatal("expected normalized input to be valid")
		}
	})

	t.Run("rejects NUL byte and comments over 2000 runes", func(t *testing.T) {
		if (domain.Input{Ratings: validRatings, Comment: strPtr(" \x00 ")}).Normalized().Valid() {
			t.Fatal("expected NUL rune to be rejected")
		}
		if (domain.Input{Ratings: validRatings, Comment: strPtr(strings.Repeat("ก", 2001))}).Normalized().Valid() {
			t.Fatal("expected >2000 runes to be rejected")
		}
	})
}

func TestDissatisfactionReasons(t *testing.T) {
	base := domain.Input{
		Ratings: domain.Ratings{Speed: domain.Dissatisfied, Quality: domain.Satisfied, Communication: domain.Satisfied, Overall: domain.Dissatisfied},
		Reasons: domain.Reasons{Speed: []string{"OTHER", "SLOW_REVIEW", "OTHER"}},
		Comment: strPtr(strings.Repeat("🙂", 2000)),
	}
	normalized := base.Normalized()
	if !normalized.Valid() || !slices.Equal(normalized.Reasons.Speed, []string{"SLOW_REVIEW", "OTHER"}) ||
		normalized.Reasons.Quality == nil || normalized.Reasons.Communication == nil {
		t.Fatalf("unexpected normalized feedback: %+v", normalized.Reasons)
	}
	for _, tc := range []struct {
		name   string
		mutate func(*domain.Input)
	}{
		{"missing verdict", func(i *domain.Input) { i.Ratings.Overall = "" }},
		{"missing reason", func(i *domain.Input) { i.Reasons.Speed = nil }},
		{"reason on satisfied dimension", func(i *domain.Input) { i.Reasons.Quality = []string{"OTHER"} }},
		{"cross-dimension reason", func(i *domain.Input) { i.Reasons.Speed = []string{"OTHER", "NOT_FIXED"} }},
		{"unknown reason", func(i *domain.Input) { i.Reasons.Speed = []string{"UNKNOWN"} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := base
			tc.mutate(&input)
			if input.Normalized().Valid() {
				t.Fatal("accepted invalid input")
			}
		})
	}
}
