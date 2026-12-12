package application

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

const metadataCategoryID = "acf94959-bf07-4f34-91d3-f4d59f2f1a2d"

type metadataEmbedHook func(context.Context, string)

func (f metadataEmbedHook) OnTicketEmbeddingChanged(ctx context.Context, id string) {
	f(ctx, id)
}

func TestUpdateTicketMetadata(t *testing.T) {
	s, ports, actor := reviewerFixture()
	ports.ticket.Title = "ไฟเสีย"
	ports.ticket.Summary = "ไฟทางเดินไม่ติด"
	ports.ticket.CategoryID = metadataCategoryID
	ports.ticket.Severity = "LOW"
	ports.ticket.UpdatedAt = time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	store := newMemoryReevalStore()
	s.SetReevaluation(store, nil)
	for _, run := range []TicketAIReevaluation{
		{ID: "pending", TicketID: ports.ticket.ID},
		{ID: "reviewed", TicketID: ports.ticket.ID, IsReviewed: true},
	} {
		store.runs[run.ID] = run
		store.order = append(store.order, run.ID)
	}
	type dispatched struct {
		ticketID  string
		committed bool
	}
	var calls []dispatched
	s.SetTicketEmbedder(metadataEmbedHook(func(_ context.Context, id string) {
		calls = append(calls, dispatched{ticketID: id, committed: ports.committed.Load()})
	}))
	wait := func(t *testing.T) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if err := s.Wait(ctx); err != nil {
			t.Fatal(err)
		}
	}

	input := TicketMetadata{
		Title: " ไฟเสีย ", Summary: ports.ticket.Summary,
		CategoryID: strings.ToUpper(metadataCategoryID), SeverityFactors: testSeverityInput("LOW"),
	}
	got, err := s.UpdateTicketMetadata(t.Context(), actor, ports.ticket.ID, input)
	wait(t)
	if err != nil || got.ReevaluationRevision != 3 || !got.UpdatedAt.Equal(ports.ticket.UpdatedAt) {
		t.Fatalf("no-op response: %+v, %v", got, err)
	}
	if ports.ticketWrites != 0 || len(ports.entries) != 0 || len(ports.activities) != 0 ||
		len(calls) != 0 || store.runs["pending"].IsOutdated {
		t.Fatal("no-op edit produced side effects")
	}

	t.Run("category unavailable", func(t *testing.T) {
		unavailable := input
		unavailable.CategoryID = "6222fb58-53a1-496f-a1d3-a1f61a0c0de8"
		ports.inactive = unavailable.CategoryID
		t.Cleanup(func() { ports.inactive = "" })

		_, err := s.UpdateTicketMetadata(t.Context(), actor, ports.ticket.ID, unavailable)
		wait(t)
		if !errors.Is(err, domain.ErrCategoryUnavailable) {
			t.Fatalf("expected category unavailable, got %v", err)
		}
		if ports.ticketWrites != 0 || len(ports.entries) != 0 || len(ports.activities) != 0 ||
			len(calls) != 0 || store.runs["pending"].IsOutdated || store.runs["reviewed"].IsOutdated {
			t.Fatal("unavailable category edit produced side effects")
		}
	})

	ports.committed.Store(false)
	input.SeverityFactors = testSeverityInput("HIGH")
	got, err = s.UpdateTicketMetadata(t.Context(), actor, ports.ticket.ID, input)
	wait(t)
	if err != nil || got.ReevaluationRevision != 4 || got.Severity != "HIGH" {
		t.Fatalf("changed response: %+v, %v", got, err)
	}
	if ports.ticketWrites != 1 || len(ports.entries) != 1 || len(ports.activities) != 1 ||
		!store.runs["pending"].IsOutdated || store.runs["reviewed"].IsOutdated {
		t.Fatal("changed edit did not produce the expected side effects")
	}
	if event := ports.activities[0]; event.Type != ticket.TicketUpdated || event.OldStatus != nil ||
		event.NewStatus != nil || event.Summary != "แก้ไขข้อมูลเรื่อง (ระดับความรุนแรง)" {
		t.Fatalf("unexpected activity: %+v", event)
	}
	if entry := ports.entries[0]; entry.Action != "UPDATE_TICKET" ||
		!reflect.DeepEqual(entry.Details["changedFields"], []string{"severity"}) {
		t.Fatalf("unexpected audit entry: %+v", entry)
	}
	if len(calls) != 1 || calls[0] != (dispatched{ticketID: ports.ticket.ID, committed: true}) {
		t.Fatalf("unexpected embedding calls: %+v", calls)
	}

	ports.rollback = errors.New("commit failed")
	input.SeverityFactors = testSeverityInput("CRITICAL")
	if _, err := s.UpdateTicketMetadata(t.Context(), actor, ports.ticket.ID, input); !errors.Is(err, ports.rollback) {
		t.Fatalf("expected commit error, got %v", err)
	}
	wait(t)
	if len(calls) != 1 {
		t.Fatalf("embedding dispatched after failed commit: %+v", calls)
	}
}

func TestMetadataSameLevelFactorEdit(t *testing.T) {
	s, ports, actor := reviewerFixture()
	ports.ticket.Title = "Lamp"
	ports.ticket.Summary = "Lamp is off"
	ports.ticket.CategoryID = metadataCategoryID
	before, err := testSeverityInput("HIGH").assessment()
	if err != nil {
		t.Fatal(err)
	}
	ports.ticket.SetSeverity(before)
	store := newMemoryReevalStore()
	s.SetReevaluation(store, nil)
	fields := testSeverityInput("HIGH")
	*fields.Urgency = 1
	got, err := s.UpdateTicketMetadata(t.Context(), actor, ports.ticket.ID, TicketMetadata{
		Title: ports.ticket.Title, Summary: ports.ticket.Summary, CategoryID: metadataCategoryID, SeverityFactors: fields,
	})
	if err != nil || got.ReevaluationRevision != 4 || got.Severity != "HIGH" || got.SeverityAssessment.Factors.Urgency != 1 {
		t.Fatalf("same-level change: %+v, %v", got, err)
	}
	if got.SeverityAssessment.RiskScore != 1.85 || ports.ticketWrites != 1 ||
		len(ports.entries) != 1 || len(ports.activities) != 1 {
		t.Fatalf("same-level change did not persist an assessed revision and audit: %+v", ports.ticket)
	}
}

func TestNormalizeTicketMetadata(t *testing.T) {
	valid := TicketMetadata{
		Title: " " + strings.Repeat("ก", 200) + " ", Summary: strings.Repeat("😀", 5000),
		CategoryID: metadataCategoryID, SeverityFactors: testSeverityInput("MEDIUM"),
	}
	got, err := normalizeTicketMetadata(valid, ticket.DefaultSeverityPolicy())
	if err != nil || got.Title != strings.TrimSpace(valid.Title) || got.Summary != valid.Summary {
		t.Fatalf("normalize valid metadata: %v", err)
	}
	for name, edit := range map[string]func(*TicketMetadata){
		"blank title":      func(v *TicketMetadata) { v.Title = " " },
		"long title":       func(v *TicketMetadata) { v.Title += "ก" },
		"blank summary":    func(v *TicketMetadata) { v.Summary = "" },
		"long summary":     func(v *TicketMetadata) { v.Summary += "😀" },
		"NUL":              func(v *TicketMetadata) { v.Summary = "a\x00b" },
		"invalid UUID":     func(v *TicketMetadata) { v.CategoryID = "category" },
		"nil UUID":         func(v *TicketMetadata) { v.CategoryID = "00000000-0000-0000-0000-000000000000" },
		"invalid severity": func(v *TicketMetadata) { v.SeverityFactors = SeverityFactorInput{} },
	} {
		t.Run(name, func(t *testing.T) {
			input := valid
			edit(&input)
			if _, err := normalizeTicketMetadata(input, ticket.DefaultSeverityPolicy()); !errors.Is(err, domain.ErrInvalid) {
				t.Fatalf("expected validation error, got %v", err)
			}
		})
	}
}
