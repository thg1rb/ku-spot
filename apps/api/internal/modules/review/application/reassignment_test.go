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
)

type reassignmentFixture struct {
	status     ticket.TicketStatus
	selected   []report.Report
	categories []MergePreviewCategory
}

func (f reassignmentFixture) Snapshot(ctx context.Context, read func(context.Context) error) error {
	return read(ctx)
}

func (f reassignmentFixture) TicketStatus(context.Context, string) (ticket.TicketStatus, error) {
	return f.status, nil
}

func (f reassignmentFixture) ConfirmedReportCount(context.Context, string) (int, error) {
	return len(f.selected) + 1, nil
}

func (f reassignmentFixture) SelectedConfirmedReports(context.Context, string, []string) ([]report.Report, error) {
	return f.selected, nil
}

func (f reassignmentFixture) ReassignReports(context.Context, string, string, []string, time.Time) error {
	return nil
}

func (f reassignmentFixture) ActiveSynthesisReferences(context.Context) ([]MergePreviewCategory, []ReevaluationDepartment, error) {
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
		Severity: "LOW", DepartmentIDs: []string{"maintenance"},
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
