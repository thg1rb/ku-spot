package application

import (
	"context"
	"errors"
	"testing"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type memoryReevalStore struct {
	runs        map[string]TicketAIReevaluation
	order       []string
	assignments []ticket.DepartmentAssignment
	reports     []ReevaluationReportInput
	activeDepts []ReevaluationDepartment
}

func newMemoryReevalStore() *memoryReevalStore {
	return &memoryReevalStore{
		runs:        make(map[string]TicketAIReevaluation),
		reports:     []ReevaluationReportInput{{ReportID: "report", Title: "Broken light", Description: "Sparking wire"}},
		activeDepts: []ReevaluationDepartment{{ID: "department", Name: "ซ่อมบำรุง"}, {ID: "dept-b", Name: "งานอาคาร"}},
	}
}

func (m *memoryReevalStore) CreatePendingReevaluation(_ context.Context, run TicketAIReevaluation) error {
	for _, id := range m.order {
		r := m.runs[id]
		if r.TicketID == run.TicketID && !r.IsReviewed && !r.IsOutdated {
			r.IsOutdated = true
			m.runs[id] = r
		}
	}
	m.runs[run.ID] = run
	m.order = append(m.order, run.ID)
	return nil
}

func (m *memoryReevalStore) LoadReevaluationInput(_ context.Context, ticketID string, revision int) (ReevaluationInput, bool, error) {
	return ReevaluationInput{
		TicketID:          ticketID,
		TicketTitle:       "Light issue",
		TicketSummary:     "Old summary",
		TicketSeverity:    "MEDIUM",
		Reports:           m.reports,
		ActiveDepartments: m.activeDepts,
	}, true, nil
}

func (m *memoryReevalStore) CompleteReevaluation(_ context.Context, reevalID string, out ReevaluationOutput) error {
	r, ok := m.runs[reevalID]
	if !ok || r.Status != report.AIPending || r.IsOutdated {
		return nil
	}
	r.Status = report.AICompleted
	r.SuggestedTitle = &out.SuggestedTitle
	r.SuggestedSummary = &out.SuggestedSummary
	r.SuggestedSeverity = &out.SuggestedSeverity
	r.RecommendedDepartmentIDs = out.RecommendedDepartmentIDs
	r.Rationale = out.Rationale
	r.ModelVersion = out.ModelVersion
	m.runs[reevalID] = r
	return nil
}

func (m *memoryReevalStore) FailReevaluation(_ context.Context, reevalID, errMsg string) error {
	r, ok := m.runs[reevalID]
	if !ok || r.Status != report.AIPending {
		return nil
	}
	r.Status = report.AIFailed
	r.ErrorMessage = &errMsg
	m.runs[reevalID] = r
	return nil
}

func (m *memoryReevalStore) FailStaleReevaluations(_ context.Context, cutoff time.Time, errMsg string) (int64, error) {
	var count int64
	for _, id := range m.order {
		r := m.runs[id]
		if r.Status == report.AIPending && r.CreatedAt.Before(cutoff) {
			r.Status = report.AIFailed
			r.ErrorMessage = &errMsg
			m.runs[id] = r
			count++
		}
	}
	return count, nil
}

func (m *memoryReevalStore) LockReevaluation(_ context.Context, ticketID, reevalID string) (TicketAIReevaluation, error) {
	r, ok := m.runs[reevalID]
	if !ok || r.TicketID != ticketID {
		return TicketAIReevaluation{}, ticket.ErrNotFound
	}
	return r, nil
}

func (m *memoryReevalStore) MarkReevaluationReviewed(_ context.Context, reevalID, _ string, _ time.Time) error {
	r := m.runs[reevalID]
	r.IsReviewed = true
	m.runs[reevalID] = r
	return nil
}

func (m *memoryReevalStore) LatestConfirmedReportID(_ context.Context, _ string) (string, error) {
	return "report", nil
}

type stubSummarizer struct {
	fn func(context.Context, ReevaluationInput) (ReevaluationOutput, error)
}

func (s stubSummarizer) SummarizeTicket(ctx context.Context, in ReevaluationInput) (ReevaluationOutput, error) {
	return s.fn(ctx, in)
}

func TestConfirmExistingAndRetryReevaluationLifecycle(t *testing.T) {
	s, p, actor := reviewerFixture()
	store := newMemoryReevalStore()
	p.assignments = []ticket.DepartmentAssignment{
		{TicketID: "ticket", DepartmentID: "department", IsCompleted: true, Name: "ซ่อมบำรุง"},
		{TicketID: "ticket", DepartmentID: "dept-b", IsCompleted: false, Name: "งานอาคาร"},
	}
	calls := 0
	s.SetReevaluation(store, stubSummarizer{fn: func(_ context.Context, _ ReevaluationInput) (ReevaluationOutput, error) {
		calls++
		if calls == 1 {
			return ReevaluationOutput{}, errors.New("upstream timeout")
		}
		return ReevaluationOutput{
			SuggestedTitle:           "Updated urgent light hazard",
			SuggestedSummary:         "Exposed wires found on campus path",
			SuggestedSeverity:        "CRITICAL",
			RecommendedDepartmentIDs: []string{"department", "inactive-dept"},
		}, nil
	}})

	if _, err := s.ConfirmExisting(t.Context(), actor, "report", ConfirmExistingInput{
		TargetTicketID: "ticket",
		Confirmation:   Confirmation{ExpectedVersion: 2, CategoryID: "category", Severity: "HIGH", DepartmentIDs: []string{"department"}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.Wait(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(store.order) != 1 {
		t.Fatalf("expected 1 reevaluation run, got %d", len(store.order))
	}
	first := store.runs[store.order[0]]
	if first.Status != report.AIFailed || first.ErrorMessage == nil || first.TicketRevision != 4 {
		t.Fatalf("expected isolated FAILED run on revision 4, got %+v", first)
	}

	// Retry via TriggerReevaluation marks the prior failed run outdated and completes revision 5.
	retried, err := s.TriggerReevaluation(t.Context(), actor, "ticket")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Wait(t.Context()); err != nil {
		t.Fatal(err)
	}
	if !store.runs[first.ID].IsOutdated {
		t.Fatalf("expected prior run to become outdated")
	}
	second := store.runs[retried.ID]
	if second.Status != report.AICompleted || len(second.RecommendedDepartmentIDs) != 1 || second.RecommendedDepartmentIDs[0] != "department" {
		t.Fatalf("unexpected completed reevaluation: %+v", second)
	}

	// Applying the outdated run fails with STALE_REEVALUATION.
	if _, err := s.ApplyReevaluation(t.Context(), actor, "ticket", first.ID, ApplyReevaluationInput{Action: "apply"}); !errors.Is(err, domain.ErrStaleReevaluation) {
		t.Fatalf("expected ErrStaleReevaluation for outdated run, got %v", err)
	}

	// Applying the latest run keeps only "department" (already completed), triggering Auto-RESOLVED.
	res, err := s.ApplyReevaluation(t.Context(), actor, "ticket", second.ID, ApplyReevaluationInput{Action: "apply"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != ticket.Resolved || p.ticket.Title != "Updated urgent light hazard" || p.ticket.Severity != "CRITICAL" {
		t.Fatalf("unexpected apply result: res=%+v ticket=%+v", res, p.ticket)
	}
	if !store.runs[second.ID].IsReviewed {
		t.Fatalf("expected applied run to be marked reviewed")
	}
	// Re-applying an already-reviewed run returns ErrStaleReevaluation (after checking active ticket).
	p.ticket.Status = ticket.Confirmed
	if _, err := s.ApplyReevaluation(t.Context(), actor, "ticket", second.ID, ApplyReevaluationInput{Action: "dismiss"}); !errors.Is(err, domain.ErrStaleReevaluation) {
		t.Fatalf("expected ErrStaleReevaluation for reviewed run, got %v", err)
	}
}

func TestApplyReevaluationGuardsAndDismiss(t *testing.T) {
	s, p, actor := reviewerFixture()
	store := newMemoryReevalStore()
	s.SetReevaluation(store, nil)
	p.ticket.ReevaluationRevision = 2
	title := "Suggested"
	summary := "Suggested summary"
	sev := ticket.Severity("HIGH")
	_ = store.CreatePendingReevaluation(t.Context(), TicketAIReevaluation{
		ID:                       "reeval-1",
		TicketID:                 "ticket",
		TriggeredByReportID:      "report",
		TicketRevision:           2,
		Status:                   report.AICompleted,
		SuggestedTitle:           &title,
		SuggestedSummary:         &summary,
		SuggestedSeverity:        &sev,
		RecommendedDepartmentIDs: []string{"department"},
	})

	// SoD check blocks co-reporter from applying or triggering.
	p.reporterIDs = []string{actor.ID}
	if _, err := s.ApplyReevaluation(t.Context(), actor, "ticket", "reeval-1", ApplyReevaluationInput{Action: "dismiss"}); !errors.Is(err, domain.ErrSoD) {
		t.Fatalf("expected ErrSoD, got %v", err)
	}
	p.reporterIDs = nil

	// Dismiss leaves ticket unchanged and marks reviewed.
	res, err := s.ApplyReevaluation(t.Context(), actor, "ticket", "reeval-1", ApplyReevaluationInput{Action: "dismiss"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != ticket.Confirmed || p.ticket.Title != "" || !store.runs["reeval-1"].IsReviewed {
		t.Fatalf("unexpected dismiss behavior: res=%+v ticket=%+v run=%+v", res, p.ticket, store.runs["reeval-1"])
	}

	// Non-reviewer cannot apply.
	nonReviewer := identity.User{ID: "user", IsActive: true, Roles: []identity.Role{identity.Reporter}}
	if _, err := s.TriggerReevaluation(t.Context(), nonReviewer, "ticket"); err == nil {
		t.Fatal("expected forbidden error for non-reviewer")
	}
}
