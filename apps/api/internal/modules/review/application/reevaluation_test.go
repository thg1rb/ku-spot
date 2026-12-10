package application

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type memoryReevalStore struct {
	runs           map[string]TicketAIReevaluation
	order          []string
	reports        []ReevaluationReportInput
	activeDepts    []ReevaluationDepartment
	inputHook      func(ReevaluationInput) ReevaluationInput
	completeErr    error
	lastSaveCtxErr error
	hasSavedCtx    bool
}

func newMemoryReevalStore() *memoryReevalStore {
	return &memoryReevalStore{
		runs:        make(map[string]TicketAIReevaluation),
		reports:     []ReevaluationReportInput{{ReportID: "report", Title: "Broken light", Description: "Sparking wire"}},
		activeDepts: []ReevaluationDepartment{{ID: "department", Name: "ซ่อมบำรุง"}, {ID: "dept-b", Name: "งานอาคาร"}},
	}
}

func (m *memoryReevalStore) OutdateTicketReevaluations(_ context.Context, ticketIDs ...string) error {
	for _, id := range m.order {
		r := m.runs[id]
		if slices.Contains(ticketIDs, r.TicketID) && !r.IsReviewed && !r.IsOutdated {
			r.IsOutdated = true
			m.runs[id] = r
		}
	}
	return nil
}

func (m *memoryReevalStore) CreatePendingReevaluation(ctx context.Context, run TicketAIReevaluation) error {
	if err := m.OutdateTicketReevaluations(ctx, run.TicketID); err != nil {
		return err
	}
	m.runs[run.ID] = run
	m.order = append(m.order, run.ID)
	return nil
}

func (m *memoryReevalStore) LoadReevaluationInput(_ context.Context, ticketID string, _ int) (ReevaluationInput, bool, error) {
	in := ReevaluationInput{
		TicketID:          ticketID,
		TicketTitle:       "Light issue",
		TicketSummary:     "Old summary",
		TicketSeverity:    "MEDIUM",
		Reports:           m.reports,
		ActiveDepartments: m.activeDepts,
	}
	if m.inputHook != nil {
		in = m.inputHook(in)
	}
	return in, true, nil
}

func (m *memoryReevalStore) CompleteReevaluation(ctx context.Context, reevalID string, out ReevaluationOutput) (bool, error) {
	m.hasSavedCtx = true
	m.lastSaveCtxErr = ctx.Err()
	if m.completeErr != nil {
		return false, m.completeErr
	}
	r, ok := m.runs[reevalID]
	if !ok || r.Status != report.AIPending || r.IsOutdated || r.IsReviewed {
		return false, nil
	}
	r.Status = report.AICompleted
	r.SuggestedTitle = &out.SuggestedTitle
	r.SuggestedSummary = &out.SuggestedSummary
	r.SuggestedSeverity = &out.SuggestedSeverity
	r.SeverityDetails = &out.SeverityDetails
	r.RecommendedDepartmentIDs = out.RecommendedDepartmentIDs
	r.Rationale = out.Rationale
	r.ModelVersion = out.ModelVersion
	m.runs[reevalID] = r
	return true, nil
}

func (m *memoryReevalStore) FailReevaluation(ctx context.Context, reevalID, errMsg string) (bool, error) {
	m.hasSavedCtx = true
	m.lastSaveCtxErr = ctx.Err()
	r, ok := m.runs[reevalID]
	if !ok || r.Status != report.AIPending || r.IsOutdated || r.IsReviewed {
		return false, nil
	}
	r.Status = report.AIFailed
	r.ErrorMessage = &errMsg
	m.runs[reevalID] = r
	return true, nil
}

func (m *memoryReevalStore) FailStaleReevaluations(_ context.Context, cutoff time.Time, errMsg string) (int64, error) {
	var count int64
	for _, id := range m.order {
		r := m.runs[id]
		if r.Status == report.AIPending && !r.IsOutdated && !r.IsReviewed && r.CreatedAt.Before(cutoff) {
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
			SuggestedTitle:    "Updated urgent light hazard",
			SuggestedSummary:  "Exposed wires found on campus path",
			SuggestedSeverity: "CRITICAL", SeverityDetails: *testSeverityDetails("CRITICAL"),
			RecommendedDepartmentIDs: []string{"department", "inactive-dept"},
		}, nil
	}})

	if _, err := s.ConfirmExisting(t.Context(), actor, "report", ConfirmExistingInput{
		TargetTicketID: "ticket",
		Confirmation:   Confirmation{ExpectedVersion: 2, CategoryID: "category", SeverityFactors: testSeverityInput("HIGH"), DepartmentIDs: []string{"department"}},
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
	if first.Status != report.AIFailed || first.ErrorMessage == nil || first.TicketRevision != 4 ||
		strings.Contains(*first.ErrorMessage, "upstream timeout") {
		t.Fatalf("expected isolated sanitized FAILED run on revision 4, got %+v", first)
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

	var hasTriggerAudit, hasFailAudit, hasCompleteAudit bool
	for _, entry := range p.entries {
		switch entry.Action {
		case "TRIGGER_REEVALUATION":
			hasTriggerAudit = entry.EntityType == "TICKET"
		case "REEVALUATE_FAILED":
			hasFailAudit = entry.EntityType == "AI_RUN" && entry.ActorType == "AI_SERVICE" && entry.EntityID == first.ID
		case "REEVALUATE_COMPLETED":
			hasCompleteAudit = entry.EntityType == "AI_RUN" && entry.ActorType == "AI_SERVICE" && entry.EntityID == second.ID
		}
	}
	if !hasTriggerAudit || !hasFailAudit || !hasCompleteAudit {
		t.Fatalf("missing expected audit entries (trigger=%v fail=%v complete=%v): %+v", hasTriggerAudit, hasFailAudit, hasCompleteAudit, p.entries)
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
		SeverityDetails:          testSeverityDetails("HIGH"),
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

	// Non-reviewer cannot trigger.
	nonReviewer := identity.User{ID: "user", IsActive: true, Roles: []identity.Role{identity.Reporter}}
	if _, err := s.TriggerReevaluation(t.Context(), nonReviewer, "ticket"); err == nil {
		t.Fatal("expected forbidden error for non-reviewer")
	}
	// Missing summarizer skips orphaned pending runs and returns 503 on manual trigger.
	if _, err := s.TriggerReevaluation(t.Context(), actor, "ticket"); !errors.Is(err, apperror.Unavailable) {
		t.Fatalf("expected ErrUnavailable when summarizer is nil, got %v", err)
	}
}

func TestApplyReevaluationMissingSeverityDetails(t *testing.T) {
	s, p, actor := reviewerFixture()
	store := newMemoryReevalStore()
	s.SetReevaluation(store, nil)
	p.ticket.Title = "Broken light"
	p.ticket.Summary = "Light is out"
	run := TicketAIReevaluation{
		ID:                  "reeval-1",
		TicketID:            p.ticket.ID,
		TriggeredByReportID: p.report.ID,
		TicketRevision:      p.ticket.ReevaluationRevision,
		Status:              report.AICompleted,
		SuggestedSeverity:   ptr(ticket.Severity("LOW")),
	}
	ctx := t.Context()
	if err := store.CreatePendingReevaluation(ctx, run); err != nil {
		t.Fatal(err)
	}

	in := ApplyReevaluationInput{Action: "apply"}
	_, err := s.ApplyReevaluation(ctx, actor, p.ticket.ID, run.ID, in)
	if !errors.Is(err, domain.ErrInvalid) || !strings.Contains(err.Error(), "completed re-evaluation is missing severity details") {
		t.Fatalf("expected invalid decision with missing severity details diagnostic, got %v", err)
	}
	if p.ticketWrites != 0 || store.runs[run.ID].IsReviewed {
		t.Fatal("invalid apply changed the ticket or marked the run reviewed")
	}

	in.SeverityFactors = testSeverityInput("CRITICAL")
	want, err := in.SeverityFactors.assessment()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.ApplyReevaluation(ctx, actor, p.ticket.ID, run.ID, in); err != nil {
		t.Fatal(err)
	}
	if p.ticketWrites == 0 || p.ticket.Severity != "CRITICAL" || p.ticket.SeverityAssessment != want {
		t.Fatalf("persisted severity %q and assessment %+v, want %+v", p.ticket.Severity, p.ticket.SeverityAssessment, want)
	}
	if !store.runs[run.ID].IsReviewed {
		t.Fatal("successful apply did not mark the run reviewed")
	}
}

func TestRunReevaluationNormalizesInputsAndUsesDetachedSaveContext(t *testing.T) {
	s, p, _ := reviewerFixture()
	store := newMemoryReevalStore()
	long5k := strings.Repeat("ก", 5000)
	longDeptName := strings.Repeat("ข", 150)
	longScope := strings.Repeat("ค", 700)
	cat := strings.Repeat("ง", 150)
	loc := strings.Repeat("จ", 250)
	assigned := make([]string, 0, 25)
	for i := range 25 {
		assigned = append(assigned, "dept-"+string(rune('a'+i)))
	}
	store.inputHook = func(in ReevaluationInput) ReevaluationInput {
		in.TicketTitle = strings.Repeat("ท", 240)
		in.TicketSummary = long5k
		in.LocationName = &loc
		in.CategoryName = &cat
		in.AssignedDepartmentIDs = assigned
		in.Reports = []ReevaluationReportInput{{
			ReportID:     "rep-1",
			Title:        "   ",
			Description:  long5k,
			LocationName: &loc,
		}}
		in.ActiveDepartments = []ReevaluationDepartment{
			{ID: "d-blank", Name: longDeptName, ResponsibilityScope: "   "},
			{ID: "d-long", Name: "Dept 2", ResponsibilityScope: longScope},
		}
		return in
	}

	var captured ReevaluationInput
	ctx, cancel := context.WithCancel(t.Context())
	s.SetReevaluation(store, stubSummarizer{fn: func(_ context.Context, in ReevaluationInput) (ReevaluationOutput, error) {
		captured = in
		cancel() // Simulate request/hook context expiration right as AI fails.
		return ReevaluationOutput{}, errors.New(`Post "http://ai:8000": context deadline exceeded`)
	}})
	_ = store.CreatePendingReevaluation(t.Context(), TicketAIReevaluation{
		ID: "reeval-norm", TicketID: "ticket", TriggeredByReportID: "rep-1", TicketRevision: 1, Status: report.AIPending,
	})

	s.runReevaluation(ctx, "reeval-norm", "ticket", 1)

	if utf8.RuneCountInString(captured.TicketTitle) != 200 ||
		utf8.RuneCountInString(captured.TicketSummary) != 4000 ||
		utf8.RuneCountInString(*captured.LocationName) != 200 ||
		utf8.RuneCountInString(*captured.CategoryName) != 120 ||
		len(captured.AssignedDepartmentIDs) != 20 ||
		utf8.RuneCountInString(captured.Reports[0].Title) != 200 ||
		utf8.RuneCountInString(captured.Reports[0].Description) != 4000 ||
		utf8.RuneCountInString(captured.ActiveDepartments[0].Name) != 120 ||
		captured.ActiveDepartments[0].ResponsibilityScope != captured.ActiveDepartments[0].Name ||
		utf8.RuneCountInString(captured.ActiveDepartments[1].ResponsibilityScope) != 600 {
		t.Fatalf("captured input not normalized to AI bounds: %+v", captured)
	}
	if !store.hasSavedCtx || store.lastSaveCtxErr != nil {
		t.Fatalf("expected detached non-canceled save context during save, saved=%v err=%v", store.hasSavedCtx, store.lastSaveCtxErr)
	}
	run := store.runs["reeval-norm"]
	if run.Status != report.AIFailed || run.ErrorMessage == nil || strings.Contains(*run.ErrorMessage, "ai:8000") {
		t.Fatalf("expected sanitized FAILED run, got %+v", run)
	}

	// CompleteReevaluation persistence failure falls back to FailReevaluation.
	store.completeErr = errors.New("db write error")
	s.SetReevaluation(store, stubSummarizer{fn: func(context.Context, ReevaluationInput) (ReevaluationOutput, error) {
		return ReevaluationOutput{SuggestedTitle: "Title", SuggestedSummary: "Summary", SuggestedSeverity: "HIGH"}, nil
	}})
	_ = store.CreatePendingReevaluation(t.Context(), TicketAIReevaluation{
		ID: "reeval-persist-err", TicketID: "ticket", TriggeredByReportID: "rep-1", TicketRevision: 2, Status: report.AIPending,
	})
	s.runReevaluation(t.Context(), "reeval-persist-err", "ticket", 2)
	if store.runs["reeval-persist-err"].Status != report.AIFailed {
		t.Fatalf("expected persistence failure fallback to FAILED, got %+v", store.runs["reeval-persist-err"])
	}

	// Dismissing a PENDING run prevents async CompleteReevaluation from overwriting it.
	store.completeErr = nil
	_ = store.CreatePendingReevaluation(t.Context(), TicketAIReevaluation{
		ID: "reeval-dismissed", TicketID: "ticket", TriggeredByReportID: "rep-1", TicketRevision: 3, Status: report.AIPending,
	})
	_ = store.MarkReevaluationReviewed(t.Context(), "reeval-dismissed", "reviewer", time.Now())
	prevAudits := len(p.entries)
	s.runReevaluation(t.Context(), "reeval-dismissed", "ticket", 3)
	if store.runs["reeval-dismissed"].Status != report.AIPending || len(p.entries) != prevAudits {
		t.Fatalf("dismissed PENDING run should not be overwritten or audited: %+v", store.runs["reeval-dismissed"])
	}
}
