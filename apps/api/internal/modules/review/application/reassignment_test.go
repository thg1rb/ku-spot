package application

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type reassignmentFixture struct {
	status          ticket.TicketStatus
	statusErr       error
	selfReportedIDs []string
	selected        []report.Report
	categories      []MergePreviewCategory
}

func (f reassignmentFixture) Snapshot(ctx context.Context, read func(context.Context) error) error {
	return read(ctx)
}

func (f reassignmentFixture) TicketStatus(context.Context, string) (ticket.TicketStatus, error) {
	return f.status, f.statusErr
}

func (f reassignmentFixture) ConfirmedReportCount(context.Context, string) (int, error) {
	return len(f.selected) + 1, nil
}

func (f reassignmentFixture) SelectedConfirmedReports(context.Context, string, []string) ([]report.Report, error) {
	return f.selected, nil
}

func (f reassignmentFixture) SelfReportedTicketIDs(context.Context, string, []string) ([]string, error) {
	return f.selfReportedIDs, nil
}

func (f reassignmentFixture) ReassignReports(context.Context, string, string, []string, time.Time) error {
	return nil
}

func (f reassignmentFixture) ActiveSynthesisReferences(context.Context, string) ([]MergePreviewCategory, []ReevaluationDepartment, error) {
	return f.categories, nil, nil
}

type splitPreviewFunc func(context.Context, SplitPreviewInput) (SplitPreview, error)

func (f splitPreviewFunc) PreviewSplitTickets(ctx context.Context, input SplitPreviewInput) (SplitPreview, error) {
	return f(ctx, input)
}

type splitTicketFixture struct{ *reviewPorts }

func (splitTicketFixture) Insert(context.Context, ticket.Ticket) error { return nil }
func (splitTicketFixture) NextNumber(context.Context, string) (string, error) {
	return "TKT-2026-00002", nil
}

type moveCandidatesQuery struct {
	*reviewPorts
	hydratedIDs []string
}

func (q *moveCandidatesQuery) Tickets(_ context.Context, _ string, filter TicketFilter, _ pagination.Query) ([]TicketSummary, int64, error) {
	q.hydratedIDs = slices.Clone(filter.IDs)
	rows := make([]TicketSummary, 0, len(filter.IDs))
	for _, id := range slices.Backward(filter.IDs) {
		rows = append(rows, TicketSummary{ID: id, Status: ticket.Confirmed, Title: "Hydrated " + id})
	}
	return rows, int64(len(rows)), nil
}

func TestListMoveCandidatesFiltersBeforeTopFiveAndPreservesRanks(t *testing.T) {
	s, p, actor := reviewerFixture()
	p.report.Status = report.Confirmed
	embedding := &report.Embedding{Model: "test", TextVersion: "v1", Dimensions: 2, Values: []float64{1, 0}}
	p.latestAI = &report.AIAnalysisRun{
		Status: report.AICompleted, ReportVersion: p.report.Version, Embedding: embedding, Keywords: []string{"light"},
	}
	query := &moveCandidatesQuery{reviewPorts: p}
	s.queries = query
	s.SetReassignment(reassignmentFixture{
		status: ticket.Confirmed, selected: []report.Report{p.report}, selfReportedIDs: []string{"owned"},
	}, nil)
	pool := []report.ActiveTicketCandidate{
		{ID: "source", Title: "Light", Embedding: embedding},
		{ID: "owned", Title: "Light", Embedding: embedding},
		{ID: "z-best", Title: "Light", Embedding: embedding},
		{ID: "f", Title: "Light"},
		{ID: "e", Title: "Light"},
		{ID: "d", Title: "Light"},
		{ID: "c", Title: "Light"},
		{ID: "b", Title: "Light"},
		{ID: "a", Title: "Light"},
		{ID: "below-threshold", Title: "Bench"},
	}
	s.SetMatcher(&stubReviewMatcher{candidates: pool})
	got, err := s.ListMoveCandidates(t.Context(), actor, "source", p.report.ID)
	want := []string{"z-best", "a", "b", "c", "d"}
	if err != nil || got.AIStatus != "COMPLETED" || len(got.Candidates) != len(want) || !slices.Equal(query.hydratedIDs, want) {
		t.Fatalf("got %+v, hydrated %v, err %v, want %v", got, query.hydratedIDs, err, want)
	}
	for i, id := range want {
		score := 40.0
		if i == 0 {
			score = 85.0
		}
		c := got.Candidates[i]
		if c.Ticket.ID != id || c.Ticket.Title != "Hydrated "+id || c.Similarity != score {
			t.Errorf("rank %d: %+v, want %s at %.1f", i+1, c, id, score)
		}
	}
}

func TestListMoveCandidatesCompletesWithoutEligibleMatches(t *testing.T) {
	s, p, actor := reviewerFixture()
	p.latestAI = &report.AIAnalysisRun{
		Status: report.AICompleted, ReportVersion: p.report.Version, Embedding: &report.Embedding{Model: "test", TextVersion: "v1", Dimensions: 2, Values: []float64{1, 0}},
	}
	s.SetMatcher(&stubReviewMatcher{candidates: []report.ActiveTicketCandidate{{ID: "source"}}})
	s.SetReassignment(reassignmentFixture{status: ticket.Confirmed, selected: []report.Report{p.report}}, nil)
	got, err := s.ListMoveCandidates(t.Context(), actor, "source", p.report.ID)
	if err != nil || got.AIStatus != "COMPLETED" || got.Candidates == nil || len(got.Candidates) != 0 {
		t.Fatalf("got %+v, err %v", got, err)
	}
}

func TestListMoveCandidatesUnavailableWithoutCurrentEmbedding(t *testing.T) {
	embedding := &report.Embedding{Model: "test", TextVersion: "v1", Dimensions: 2, Values: []float64{1, 0}}
	for _, tc := range []struct {
		name    string
		run     *report.AIAnalysisRun
		matcher bool
	}{
		{name: "missing matcher", run: &report.AIAnalysisRun{Status: report.AICompleted, ReportVersion: 2, Embedding: embedding}},
		{name: "missing run", matcher: true},
		{name: "failed", matcher: true, run: &report.AIAnalysisRun{Status: report.AIFailed, ReportVersion: 2, Embedding: embedding}},
		{name: "outdated", matcher: true, run: &report.AIAnalysisRun{Status: report.AICompleted, ReportVersion: 2, Embedding: embedding, IsOutdated: true}},
		{name: "version mismatch", matcher: true, run: &report.AIAnalysisRun{Status: report.AICompleted, ReportVersion: 1, Embedding: embedding}},
		{name: "no embedding", matcher: true, run: &report.AIAnalysisRun{Status: report.AICompleted, ReportVersion: 2}},
		{name: "empty embedding", matcher: true, run: &report.AIAnalysisRun{
			Status: report.AICompleted, ReportVersion: 2, Embedding: &report.Embedding{},
		}},
		{name: "dimension mismatch", matcher: true, run: &report.AIAnalysisRun{
			Status: report.AICompleted, ReportVersion: 2,
			Embedding: &report.Embedding{Model: "test", Dimensions: 2, Values: []float64{1}},
		}},
		{name: "blank model", matcher: true, run: &report.AIAnalysisRun{
			Status: report.AICompleted, ReportVersion: 2,
			Embedding: &report.Embedding{Model: " ", Dimensions: 2, Values: []float64{1, 0}},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, p, actor := reviewerFixture()
			p.latestAI = tc.run
			s.SetReassignment(reassignmentFixture{status: ticket.Confirmed, selected: []report.Report{p.report}}, nil)
			matcher := &stubReviewMatcher{}
			if tc.matcher {
				s.SetMatcher(matcher)
			}
			got, err := s.ListMoveCandidates(t.Context(), actor, "source", p.report.ID)
			if err != nil || got.AIStatus != "UNAVAILABLE" || got.Candidates == nil || len(got.Candidates) != 0 || matcher.calls != 0 {
				t.Fatalf("got %+v, err %v, matching calls %d", got, err, matcher.calls)
			}
		})
	}
}

func TestListMoveCandidatesSourceGuards(t *testing.T) {
	for _, tc := range []struct {
		name       string
		status     ticket.TicketStatus
		statusErr  error
		ownsTicket bool
		ownsReport bool
		linked     bool
		want       error
	}{
		{name: "missing ticket", statusErr: ticket.ErrNotFound, want: ticket.ErrNotFound},
		{name: "ticket SoD before final", status: ticket.Resolved, ownsTicket: true, want: domain.ErrSoD},
		{name: "final ticket before report membership", status: ticket.Resolved, want: ticket.ErrFinal},
		{name: "unlinked report", status: ticket.Confirmed, want: report.ErrNotFound},
		{name: "report SoD", status: ticket.Confirmed, linked: true, ownsReport: true, want: domain.ErrSoD},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, p, actor := reviewerFixture()
			if tc.ownsTicket {
				p.reporterIDs = []string{actor.ID}
			}
			if tc.ownsReport {
				p.report.ReporterID = actor.ID
			}
			fixture := reassignmentFixture{status: tc.status, statusErr: tc.statusErr}
			if tc.linked {
				fixture.selected = []report.Report{p.report}
			}
			s.SetReassignment(fixture, nil)
			matcher := &stubReviewMatcher{}
			s.SetMatcher(matcher)
			_, err := s.ListMoveCandidates(t.Context(), actor, "source", p.report.ID)
			if !errors.Is(err, tc.want) || matcher.calls != 0 {
				t.Fatalf("got %v, matching calls %d, want %v", err, matcher.calls, tc.want)
			}
		})
	}
}

func TestReassignmentUnavailableWithoutStore(t *testing.T) {
	s, _, actor := reviewerFixture()
	ctx := t.Context()
	_, moveErr := s.MoveReport(ctx, actor, "source", "report", MoveReportInput{TargetTicketID: "target"})
	_, previewErr := s.PreviewSplit(ctx, actor, "source", SplitPreviewRequest{ReportIDs: []string{"report"}})
	_, splitErr := s.SplitTicket(ctx, actor, "source", SplitTicketInput{})
	for action, err := range map[string]error{"Move": moveErr, "Preview": previewErr, "Split": splitErr} {
		if !errors.Is(err, apperror.Unavailable) {
			t.Errorf("%s returned %v, want unavailable", action, err)
		}
	}
}

func TestMoveChecksSeparationOfDutiesBeforeFinalStatus(t *testing.T) {
	const first = "00000000-0000-0000-0000-000000000001"
	const second = "00000000-0000-0000-0000-000000000002"
	for _, pair := range []struct{ name, source, target string }{
		{name: "source first", source: first, target: second},
		{name: "target first", source: second, target: first},
	} {
		t.Run(pair.name, func(t *testing.T) {
			s, _, actor := reviewerFixture()
			ports := &mergePorts{
				ticketsByID: map[string]ticket.Ticket{
					pair.source: {ID: pair.source, Status: ticket.Resolved},
					pair.target: {ID: pair.target, Status: ticket.Confirmed},
				},
				reportersByID: map[string][]string{pair.target: {actor.ID}},
			}
			s.tickets, s.queries = ports, ports
			s.SetReassignment(reassignmentFixture{}, nil)
			_, err := s.MoveReport(t.Context(), actor, pair.source, "report", MoveReportInput{TargetTicketID: pair.target})
			if !errors.Is(err, domain.ErrSoD) || !slices.Equal(ports.lockOrder, []string{first, second}) {
				t.Fatalf("expected SoD and sorted locks, got %v, %v", err, ports.lockOrder)
			}
		})
	}
}

func TestPreviewSplitChecksSeparationOfDutiesBeforeFinalStatus(t *testing.T) {
	s, ports, actor := reviewerFixture()
	ports.reporterIDs = []string{actor.ID}
	s.SetReassignment(reassignmentFixture{status: ticket.Resolved}, nil)
	_, err := s.PreviewSplit(t.Context(), actor, ports.ticket.ID, SplitPreviewRequest{ReportIDs: []string{"report"}})
	if !errors.Is(err, domain.ErrSoD) {
		t.Fatalf("expected SoD, got %v", err)
	}
}

func TestPreviewSplitNormalizesCategories(t *testing.T) {
	s, ports, actor := reviewerFixture()
	categories := []MergePreviewCategory{
		{ID: " ", Name: "Blank code"},
		{ID: strings.Repeat("ก", 65), Name: "Long code"},
		{ID: "blank-name", Name: " "},
		{ID: " lighting ", Name: " " + strings.Repeat("ก", 121), Description: strings.Repeat("x", 401)},
	}
	for i := len(categories); i < 51; i++ {
		categories = append(categories, MergePreviewCategory{ID: fmt.Sprintf("category-%d", i), Name: "Category"})
	}
	fixture := reassignmentFixture{status: ticket.Confirmed, selected: []report.Report{ports.report}, categories: categories}
	s.SetReassignment(fixture, splitPreviewFunc(func(_ context.Context, input SplitPreviewInput) (SplitPreview, error) {
		if len(input.ActiveCategories) != 47 || input.ActiveCategories[0].ID != "lighting" ||
			input.ActiveCategories[0].Name != strings.Repeat("ก", 120) ||
			input.ActiveCategories[0].Description != strings.Repeat("x", 400) ||
			input.ActiveCategories[46].ID != "category-49" {
			t.Fatalf("unexpected categories: %+v", input.ActiveCategories)
		}
		return SplitPreview{MergeTicketsPreview: MergeTicketsPreview{
			SuggestedTitle: "Lamp", SuggestedSummary: "Fix lamp", SuggestedSeverity: "LOW",
		}}, nil
	}))
	_, err := s.PreviewSplit(t.Context(), actor, ports.ticket.ID, SplitPreviewRequest{ReportIDs: []string{ports.report.ID}})
	if err != nil {
		t.Fatal(err)
	}
}

func TestSplitDispatchesAllEventsAndReevaluationAfterCommit(t *testing.T) {
	s, ports, actor := reviewerFixture()
	fixture := splitTicketFixture{reviewPorts: ports}
	s.tickets, s.numbers = fixture, fixture
	s.hookSem = make(chan struct{}, 1)
	other := ports.report
	other.ID = "other-report"
	s.SetReassignment(reassignmentFixture{selected: []report.Report{ports.report, other}}, nil)
	var notified []MajorEvent
	s.notify = notificationFunc(func(_ context.Context, event MajorEvent) {
		if !ports.committed.Load() {
			t.Error("notification dispatched before commit")
		}
		notified = append(notified, event)
	})
	ran := false
	s.reevaluate = hookFunc(func(_ context.Context, ticketID, reportID string, revision int) {
		ran = true
		if !ports.committed.Load() || ticketID != ports.ticket.ID || reportID != other.ID || revision != 4 {
			t.Errorf("unexpected re-evaluation: %q %q revision %d", ticketID, reportID, revision)
		}
	})
	result, err := s.SplitTicket(t.Context(), actor, ports.ticket.ID, SplitTicketInput{
		ReportIDs: []string{ports.report.ID, other.ID}, PrimaryLocationReportID: other.ID,
		Title: "New ticket", Summary: "Fix lamps", CategoryID: "lighting",
		SeverityFactors: testSeverityInput("LOW"), DepartmentIDs: []string{"maintenance"},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	if err := s.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	want := []MajorEvent{
		{Type: notifications.EventReportReassigned, TicketID: result.NewTicketID, ReportID: other.ID, PreviousTicketNumber: ports.ticket.TicketNumber},
		{Type: notifications.EventReportReassigned, TicketID: result.NewTicketID, ReportID: ports.report.ID, PreviousTicketNumber: ports.ticket.TicketNumber},
	}
	if !ran || !slices.Equal(notified, want) {
		t.Fatalf("re-evaluation ran: %t, notifications: %+v, want %+v", ran, notified, want)
	}
}
