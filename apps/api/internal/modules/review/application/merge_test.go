package application

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type mergePorts struct {
	*reviewPorts
	ticketsByID     map[string]ticket.Ticket
	reportersByID   map[string][]string
	assignsByID     map[string][]ticket.DepartmentAssignment
	lockOrder       []string
	previewSource   MergeTicketContext
	previewTarget   MergeTicketContext
	activeCats      []MergePreviewCategory
	activeDepts     []ReevaluationDepartment
	mergerOut       MergeTicketsPreview
	mergerErr       error
	movedReports    int64
	movedAffected   int64
	outdatedIDs     []string
	deletedSourceID string
	deletedTargetID string
	deleteKeys      []string
	deletedObjKeys  []string
	lastMergerInput MergePreviewInput
}

func (m *mergePorts) Lock(_ context.Context, id string) (ticket.Ticket, error) {
	m.lockOrder = append(m.lockOrder, id)
	t, ok := m.ticketsByID[id]
	if !ok {
		return ticket.Ticket{}, ticket.ErrNotFound
	}
	return t, nil
}

func (m *mergePorts) SaveState(_ context.Context, value ticket.Ticket) error {
	m.ticketsByID[value.ID] = value
	return nil
}

func (m *mergePorts) ConfirmedReporterIDs(_ context.Context, id string) ([]string, error) {
	return m.reportersByID[id], nil
}

func (m *mergePorts) Assignments(_ context.Context, id string) ([]ticket.DepartmentAssignment, error) {
	return m.assignsByID[id], nil
}

func (m *mergePorts) AddAssignment(_ context.Context, a ticket.DepartmentAssignment) error {
	m.assignsByID[a.TicketID] = append(m.assignsByID[a.TicketID], a)
	return nil
}

func (m *mergePorts) RemoveAssignments(_ context.Context, ticketID string, ids []string) error {
	filtered := m.assignsByID[ticketID][:0]
	for _, a := range m.assignsByID[ticketID] {
		if !slices.Contains(ids, a.DepartmentID) {
			filtered = append(filtered, a)
		}
	}
	m.assignsByID[ticketID] = filtered
	return nil
}

func (m *mergePorts) LoadMergePreview(_ context.Context, sourceID, targetID string) (MergeTicketContext, MergeTicketContext, []MergePreviewCategory, []ReevaluationDepartment, error) {
	if _, ok := m.ticketsByID[sourceID]; !ok {
		return MergeTicketContext{}, MergeTicketContext{}, nil, nil, ticket.ErrNotFound
	}
	if _, ok := m.ticketsByID[targetID]; !ok {
		return MergeTicketContext{}, MergeTicketContext{}, nil, nil, ticket.ErrNotFound
	}
	return m.previewSource, m.previewTarget, m.activeCats, m.activeDepts, nil
}

func (m *mergePorts) TransferConfirmedReports(_ context.Context, _, _ string) (int64, error) {
	return m.movedReports, nil
}

func (m *mergePorts) MergeAffectedUsers(_ context.Context, _, _ string) (int64, error) {
	return m.movedAffected, nil
}

func (m *mergePorts) OutdateTicketReevaluations(_ context.Context, ticketIDs ...string) error {
	m.outdatedIDs = append(m.outdatedIDs, ticketIDs...)
	return nil
}

func (m *mergePorts) DeleteSourceTicket(_ context.Context, sourceID, targetID string) ([]string, error) {
	m.deletedSourceID = sourceID
	m.deletedTargetID = targetID
	delete(m.ticketsByID, sourceID)
	delete(m.assignsByID, sourceID)
	return append([]string(nil), m.deleteKeys...), nil
}

func (m *mergePorts) DeleteObjects(_ context.Context, keys []string) {
	m.deletedObjKeys = append([]string(nil), keys...)
}

func (m *mergePorts) MergeTickets(_ context.Context, in MergePreviewInput) (MergeTicketsPreview, error) {
	m.lastMergerInput = in
	if m.mergerErr != nil {
		return MergeTicketsPreview{}, m.mergerErr
	}
	return m.mergerOut, nil
}

func mergeFixture() (*Service, *mergePorts, identity.User) {
	base := &reviewPorts{}
	srcID := "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
	tgtID := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	ports := &mergePorts{
		reviewPorts: base,
		ticketsByID: map[string]ticket.Ticket{
			srcID: {ID: srcID, TicketNumber: "TKT-2026-00002", Title: "Source", Summary: "Source sum", Status: ticket.InProgress, CategoryID: "cat-1", Severity: "MEDIUM"},
			tgtID: {ID: tgtID, TicketNumber: "TKT-2026-00001", Title: "Target", Summary: "Target sum", Status: ticket.InProgress, CategoryID: "cat-1", Severity: "HIGH", ReevaluationRevision: 1},
		},
		reportersByID: map[string][]string{
			srcID: {"reporter-a"},
			tgtID: {"reporter-b"},
		},
		assignsByID: map[string][]ticket.DepartmentAssignment{
			srcID: {{TicketID: srcID, DepartmentID: "dept-2"}},
			tgtID: {{TicketID: tgtID, DepartmentID: "dept-1", Name: "ซ่อมบำรุง", IsCompleted: true}},
		},
		previewSource: MergeTicketContext{ID: srcID, TicketNumber: "TKT-2026-00002", Title: "Source", Summary: "Source sum", Status: ticket.InProgress, CategoryID: "cat-1", Severity: "MEDIUM", DepartmentIDs: []string{"dept-2"}},
		previewTarget: MergeTicketContext{ID: tgtID, TicketNumber: "TKT-2026-00001", Title: "Target", Summary: "Target sum", Status: ticket.InProgress, CategoryID: "cat-1", Severity: "HIGH", DepartmentIDs: []string{"dept-1"}},
		activeCats:    []MergePreviewCategory{{ID: "cat-1", Name: "ไฟฟ้า"}, {ID: "cat-2", Name: "ประปา"}},
		activeDepts:   []ReevaluationDepartment{{ID: "dept-1", Name: "ซ่อมบำรุง"}, {ID: "dept-2", Name: "อาคาร"}},
		movedReports:  2,
		movedAffected: 3,
	}
	campus := "campus"
	actor := identity.User{ID: "reviewer", IsActive: true, Roles: []identity.Role{identity.Reviewer}, ReviewerCampusID: &campus}
	s := New(ports, base, ports, base, base, nil, base, NoopHooks{}, NoopHooks{}, func() time.Time {
		return time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	})
	s.SetMerger(ports, ports, ports)
	return s, ports, actor
}

func TestPreviewMergeAuthorizationAndSanitization(t *testing.T) {
	s, ports, actor := mergeFixture()
	srcID := ports.previewSource.ID
	tgtID := ports.previewTarget.ID

	invalidCat := "inactive-cat"
	ports.mergerOut = MergeTicketsPreview{
		SuggestedTitle:           "Merged title",
		SuggestedSummary:         "Merged summary",
		SuggestedCategoryID:      &invalidCat,
		SuggestedSeverity:        "CRITICAL",
		RecommendedDepartmentIDs: []string{"dept-2", "unknown-dept", "dept-2"},
		Keywords:                 nil,
	}
	got, err := s.PreviewMerge(t.Context(), actor, PreviewMergeInput{SourceTicketID: srcID, TargetTicketID: tgtID})
	if err != nil {
		t.Fatalf("PreviewMerge failed: %v", err)
	}
	if got.SuggestedCategoryID != nil || !slices.Equal(got.RecommendedDepartmentIDs, []string{"dept-2"}) || got.Keywords == nil {
		t.Fatalf("unexpected sanitized preview: %+v", got)
	}

	// Same ticket rejected
	if _, err := s.PreviewMerge(t.Context(), actor, PreviewMergeInput{SourceTicketID: srcID, TargetTicketID: srcID}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("expected ErrInvalid for same ticket, got %v", err)
	}

	// SoD on source ticket rejected
	ports.reportersByID[srcID] = []string{actor.ID}
	if _, err := s.PreviewMerge(t.Context(), actor, PreviewMergeInput{SourceTicketID: srcID, TargetTicketID: tgtID}); !errors.Is(err, domain.ErrSoD) {
		t.Fatalf("expected ErrSoD on source, got %v", err)
	}
	ports.reportersByID[srcID] = []string{"reporter-a"}

	// AI outage returns Unavailable
	ports.mergerErr = errors.New("ai down")
	if _, err := s.PreviewMerge(t.Context(), actor, PreviewMergeInput{SourceTicketID: srcID, TargetTicketID: tgtID}); !errors.Is(err, apperror.Unavailable) {
		t.Fatalf("expected Unavailable on AI outage, got %v", err)
	}
}

func TestMergeTicketsCanonicalLockAndAutoResolve(t *testing.T) {
	s, ports, actor := mergeFixture()
	ports.deleteKeys = []string{"activities/deleted-evidence.png"}
	srcID := ports.previewSource.ID
	tgtID := ports.previewTarget.ID

	// Keeping only dept-1 (already completed on target) triggers BR-DEP-007 Auto-RESOLVED on target and deletes source.
	res, err := s.MergeTickets(t.Context(), actor, MergeTicketsInput{
		SourceTicketID:  srcID,
		TargetTicketID:  tgtID,
		Title:           "Merged target title",
		Summary:         "Merged target summary",
		CategoryID:      "cat-2",
		SeverityFactors: testSeverityInput("CRITICAL"),
		DepartmentIDs:   []string{"dept-1"},
	})
	if err != nil {
		t.Fatalf("MergeTickets failed: %v", err)
	}
	if !ports.committed.Load() {
		t.Fatal("expected committed transaction")
	}
	// Canonical lock order: aaaa... before bbbb...
	if !slices.Equal(ports.lockOrder, []string{tgtID, srcID}) {
		t.Fatalf("expected sorted lock order [%s %s], got %v", tgtID, srcID, ports.lockOrder)
	}
	if res.TargetStatus != ticket.Resolved || res.MovedReportCount != 2 || res.MovedAffectedCount != 3 {
		t.Fatalf("unexpected merge result: %+v", res)
	}
	if ports.deletedSourceID != srcID || ports.deletedTargetID != tgtID || !slices.Equal(ports.outdatedIDs, []string{tgtID}) {
		t.Fatalf("expected source deleted (%s -> %s) and target reevaluations outdated, got src=%s tgt=%s outdated=%v",
			srcID, tgtID, ports.deletedSourceID, ports.deletedTargetID, ports.outdatedIDs)
	}
	if !slices.Equal(ports.deletedObjKeys, []string{"activities/deleted-evidence.png"}) {
		t.Fatalf("expected post-commit evidence object cleanup, got %v", ports.deletedObjKeys)
	}
	if ports.ticketsByID[tgtID].CategoryID != "cat-2" || ports.ticketsByID[tgtID].ReevaluationRevision != 2 {
		t.Fatalf("expected target category and revision updated: %+v", ports.ticketsByID[tgtID])
	}
	if _, exists := ports.ticketsByID[srcID]; exists {
		t.Fatal("expected source ticket to be deleted after merge")
	}
	if len(ports.entries) < 2 {
		t.Fatalf("expected audit logs for both tickets, got %d", len(ports.entries))
	}
}

func TestPreviewMergeNormalizesAISchemaBounds(t *testing.T) {
	s, ports, actor := mergeFixture()
	srcID := ports.previewSource.ID
	tgtID := ports.previewTarget.ID

	manyDepts := make([]string, 0, 25)
	for i := range 25 {
		manyDepts = append(manyDepts, fmt.Sprintf("dept-%02d", i))
	}
	ports.previewSource.Summary = strings.Repeat("ก", 4500)
	ports.previewSource.DepartmentIDs = manyDepts
	ports.activeCats = []MergePreviewCategory{{
		ID:          "cat-1",
		Name:        strings.Repeat("ข", 140),
		Description: strings.Repeat("ค", 500),
	}}
	ports.activeDepts = []ReevaluationDepartment{
		{ID: "dept-1", Name: strings.Repeat("ง", 130), ResponsibilityScope: "   "},
		{ID: "dept-2", Name: "อาคาร", ResponsibilityScope: strings.Repeat("จ", 700)},
	}
	ports.mergerOut = MergeTicketsPreview{
		SuggestedTitle:           "Merged",
		SuggestedSummary:         "Summary",
		SuggestedSeverity:        "HIGH",
		RecommendedDepartmentIDs: []string{"dept-1"},
	}

	if _, err := s.PreviewMerge(t.Context(), actor, PreviewMergeInput{SourceTicketID: srcID, TargetTicketID: tgtID}); err != nil {
		t.Fatalf("PreviewMerge failed: %v", err)
	}
	in := ports.lastMergerInput
	if utf8.RuneCountInString(in.Source.Summary) != 4000 {
		t.Fatalf("expected source summary truncated to 4000 runes, got %d", utf8.RuneCountInString(in.Source.Summary))
	}
	if len(in.Source.DepartmentIDs) != 20 {
		t.Fatalf("expected department IDs capped at 20, got %d", len(in.Source.DepartmentIDs))
	}
	if utf8.RuneCountInString(in.ActiveCategories[0].Name) != 120 || utf8.RuneCountInString(in.ActiveCategories[0].Description) != 400 {
		t.Fatalf("expected category name/description bounded, got name=%d desc=%d",
			utf8.RuneCountInString(in.ActiveCategories[0].Name), utf8.RuneCountInString(in.ActiveCategories[0].Description))
	}
	if in.ActiveDepts[0].ResponsibilityScope != in.ActiveDepts[0].Name || utf8.RuneCountInString(in.ActiveDepts[0].Name) != 120 {
		t.Fatalf("expected blank scope fallback to truncated name, got %+v", in.ActiveDepts[0])
	}
	if utf8.RuneCountInString(in.ActiveDepts[1].ResponsibilityScope) != 600 {
		t.Fatalf("expected responsibility scope capped at 600 runes, got %d", utf8.RuneCountInString(in.ActiveDepts[1].ResponsibilityScope))
	}
}

func TestMergeTicketsLockAndSoDPrecedenceBeforeInactiveRefs(t *testing.T) {
	s, ports, actor := mergeFixture()
	srcID := ports.previewSource.ID
	tgtID := ports.previewTarget.ID

	ports.inactive = "inactive-ref"
	ports.reportersByID[srcID] = []string{actor.ID}
	if _, err := s.MergeTickets(t.Context(), actor, MergeTicketsInput{
		SourceTicketID:  srcID,
		TargetTicketID:  tgtID,
		Title:           "Title",
		Summary:         "Summary",
		CategoryID:      "inactive-ref",
		SeverityFactors: testSeverityInput("HIGH"),
		DepartmentIDs:   []string{"inactive-ref"},
	}); !errors.Is(err, domain.ErrSoD) {
		t.Fatalf("expected ErrSoD before inactive category/department error, got %v", err)
	}

	ports.reportersByID[srcID] = []string{"reporter-a"}
	src := ports.ticketsByID[srcID]
	src.Status = ticket.Resolved
	ports.ticketsByID[srcID] = src
	if _, err := s.MergeTickets(t.Context(), actor, MergeTicketsInput{
		SourceTicketID:  srcID,
		TargetTicketID:  tgtID,
		Title:           "Title",
		Summary:         "Summary",
		CategoryID:      "inactive-ref",
		SeverityFactors: testSeverityInput("HIGH"),
		DepartmentIDs:   []string{"inactive-ref"},
	}); !errors.Is(err, ticket.ErrFinal) {
		t.Fatalf("expected ErrFinal before inactive category/department error, got %v", err)
	}
}
