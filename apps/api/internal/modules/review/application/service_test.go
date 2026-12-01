package application

import (
	"context"
	"errors"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type reviewPorts struct {
	QueryStore
	TicketStore
	queueItems                 []QueueItem
	report                     report.Report
	ticket                     ticket.Ticket
	latestAI                   *report.AIAnalysisRun
	assignments                []ticket.DepartmentAssignment
	reporterIDs                []string
	inactive                   string
	locationChecks             int
	reportWrites, ticketWrites int
	entries                    []audit.Entry
	activities                 []ticket.PublicActivityEvent
	rollback                   error
	committed                  atomic.Bool
}

func (p *reviewPorts) WithTx(ctx context.Context, run func(context.Context) error) error {
	if err := run(ctx); err != nil {
		return err
	}
	if p.rollback != nil {
		return p.rollback
	}
	p.committed.Store(true)
	return nil
}

func (p *reviewPorts) Find(context.Context, string, bool) (report.Report, error) {
	return p.report, nil
}
func (p *reviewPorts) Lock(context.Context, string) (ticket.Ticket, error) { return p.ticket, nil }
func (p *reviewPorts) ConfirmedReporterIDs(context.Context, string) ([]string, error) {
	return p.reporterIDs, nil
}
func (p *reviewPorts) LatestAnalysis(context.Context, string) (*report.AIAnalysisRun, error) {
	return p.latestAI, nil
}
func (p *reviewPorts) Queue(context.Context, string, QueueFilter, pagination.Query) ([]QueueItem, int64, error) {
	out := make([]QueueItem, len(p.queueItems))
	for i, item := range p.queueItems {
		if item.LatestAiRun != nil {
			copyRun := *item.LatestAiRun
			item.LatestAiRun = &copyRun
		}
		out[i] = item
	}
	return out, int64(len(out)), nil
}
func (p *reviewPorts) Counts(context.Context, string) (QueueCounts, error) {
	return QueueCounts{PendingCount: int64(len(p.queueItems))}, nil
}
func (p *reviewPorts) SaveReview(_ context.Context, value report.Report) error {
	p.reportWrites++
	p.report = value
	return nil
}
func (p *reviewPorts) SaveState(_ context.Context, value ticket.Ticket) error {
	p.ticketWrites++
	p.ticket = value
	return nil
}
func (p *reviewPorts) IsActiveLocation(_ context.Context, id string) (bool, error) {
	p.locationChecks++
	return id != p.inactive, nil
}
func (p *reviewPorts) IsActiveCategory(_ context.Context, id string) (bool, error) {
	return id != p.inactive, nil
}
func (p *reviewPorts) IsActiveDepartment(_ context.Context, id string) (bool, error) {
	return id != p.inactive, nil
}
func (p *reviewPorts) Assignments(context.Context, string) ([]ticket.DepartmentAssignment, error) {
	return p.assignments, nil
}
func (p *reviewPorts) AddAssignment(_ context.Context, a ticket.DepartmentAssignment) error {
	p.assignments = append(p.assignments, a)
	return nil
}
func (p *reviewPorts) RemoveAssignments(_ context.Context, _ string, ids []string) error {
	filtered := p.assignments[:0]
	for _, a := range p.assignments {
		if !slices.Contains(ids, a.DepartmentID) {
			filtered = append(filtered, a)
		}
	}
	p.assignments = filtered
	return nil
}
func (p *reviewPorts) Record(_ context.Context, entry audit.Entry) error {
	p.entries = append(p.entries, entry)
	return nil
}
func (p *reviewPorts) AppendActivity(_ context.Context, activity ticket.PublicActivityEvent) error {
	p.activities = append(p.activities, activity)
	return nil
}

type hookFunc func(context.Context, string, string, int)

func (f hookFunc) OnTicketConfirmedReportChanged(ctx context.Context, ticketID, reportID string, revision int) {
	f(ctx, ticketID, reportID, revision)
}

type notificationFunc func(context.Context, MajorEvent)

func (f notificationFunc) OnMajorEvent(ctx context.Context, event MajorEvent) { f(ctx, event) }

func ptr[T any](value T) *T { return &value }

func reviewerFixture() (*Service, *reviewPorts, identity.User) {
	p := &reviewPorts{
		report: report.Report{ID: "report", Status: report.PendingReview, ReporterID: "owner", Version: 2,
			Title: "Broken light", Description: "Light is out", ReportNumber: ptr("RPT-2026-00001"),
			RequestedTargetTicketID: ptr("other-ticket"),
			Location:                report.Location{ID: ptr("original"), Name: ptr("Gate"), Lat: ptr(13.85), Lng: ptr(100.56)}},
		ticket:      ticket.Ticket{ID: "ticket", TicketNumber: "TKT-2026-00001", Status: ticket.Confirmed, ReevaluationRevision: 3},
		assignments: []ticket.DepartmentAssignment{{DepartmentID: "department"}},
	}
	actor := identity.User{ID: "reviewer", IsActive: true, Roles: []identity.Role{identity.Reviewer}}
	s := New(p, p, p, p, p, nil, p, NoopHooks{}, NoopHooks{}, time.Now)
	return s, p, actor
}

func TestConfirmExistingAuthorizationAndValidation(t *testing.T) {
	for _, tc := range []struct {
		name      string
		configure func(*reviewPorts, *identity.User, *ConfirmExistingInput)
		want      error
	}{
		{"inactive reviewer", func(_ *reviewPorts, u *identity.User, _ *ConfirmExistingInput) { u.IsActive = false }, apperror.Unauthenticated},
		{"reporter role", func(_ *reviewPorts, u *identity.User, _ *ConfirmExistingInput) {
			u.Roles = []identity.Role{identity.Reporter}
		}, apperror.Forbidden},
		{"administrator", func(_ *reviewPorts, u *identity.User, _ *ConfirmExistingInput) {
			u.Roles = []identity.Role{identity.Administrator}
		}, report.ErrAdmin},
		{"report owner", func(p *reviewPorts, u *identity.User, _ *ConfirmExistingInput) { p.report.ReporterID = u.ID }, domain.ErrSoD},
		{"ticket co-reporter", func(p *reviewPorts, u *identity.User, _ *ConfirmExistingInput) { p.reporterIDs = []string{u.ID} }, domain.ErrSoD},
		{"stale", func(_ *reviewPorts, _ *identity.User, in *ConfirmExistingInput) { in.ExpectedVersion = 1 }, domain.StaleVersion{Expected: 1, Current: 2}},
		{"category disabled", func(p *reviewPorts, _ *identity.User, in *ConfirmExistingInput) { p.inactive = in.CategoryID }, domain.ErrCategoryUnavailable},
		{"department disabled", func(p *reviewPorts, _ *identity.User, in *ConfirmExistingInput) { p.inactive = in.DepartmentIDs[0] }, domain.ErrDepartmentUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, p, actor := reviewerFixture()
			in := ConfirmExistingInput{TargetTicketID: "ticket", Confirmation: Confirmation{
				ExpectedVersion: 2, CategoryID: "category", Severity: "HIGH", DepartmentIDs: []string{"department"},
			}}
			tc.configure(p, &actor, &in)
			if _, err := s.ConfirmExisting(t.Context(), actor, "report", in); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			if p.reportWrites != 0 || p.ticketWrites != 0 || len(p.entries) != 0 {
				t.Fatal("an invalid decision wrote state or audit history")
			}
		})
	}
}

func TestCorrectLocationAndNoOp(t *testing.T) {
	for _, tc := range []struct {
		name, locationID, description string
		title                         *string
		wantVersion, checks           int
		want                          error
	}{
		{"retains disabled location", "original", "Edited detail", nil, 3, 0, nil},
		{"rejects new disabled location", "disabled", "Edited detail", nil, 0, 1, report.ErrLocationUnavailable},
		{"normalized no-op", "original", "  Light is out ", ptr("  Verified light  "), 2, 0, nil},
		{"omitted title no-op", "original", "Light is out", nil, 2, 0, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, p, actor := reviewerFixture()
			p.report.Status, p.report.TicketID = report.Confirmed, &p.ticket.ID
			p.report.AIGeneratedTitle = ptr("Verified light")
			p.inactive = tc.locationID
			hooks := make(chan int, 1)
			s.reevaluate = hookFunc(func(_ context.Context, _, _ string, version int) { hooks <- version })
			location := p.report.Location
			location.ID, location.Name = ptr(tc.locationID), ptr(" Gate ")
			got, err := s.Correct(t.Context(), actor, "report", Correction{ReportTitle: tc.title, Description: tc.description, Location: location})
			if !errors.Is(err, tc.want) || (err == nil && got.Version != tc.wantVersion) || p.locationChecks != tc.checks {
				t.Fatalf("result %+v, err %v, location checks %d", got, err, p.locationChecks)
			}
			if tc.wantVersion == 3 {
				if len(p.entries) != 1 || p.ticket.ReevaluationRevision != 4 {
					t.Fatalf("missing audit or revision: %+v", p.entries)
				}
				select {
				case version := <-hooks:
					if version != 4 {
						t.Fatalf("hook revision = %d", version)
					}
				case <-time.After(time.Second):
					t.Fatal("hook not dispatched")
				}
			} else {
				if p.reportWrites != 0 || p.ticketWrites != 0 || len(p.entries) != 0 {
					t.Fatal("no-op or rejected correction wrote state")
				}
				assertNoHook(t, hooks)
			}
		})
	}
}

func TestReplaceDepartmentsNoOp(t *testing.T) {
	s, p, actor := reviewerFixture()
	got, err := s.ReplaceDepartments(t.Context(), actor, "ticket", []string{"department", "department"})
	if err != nil || got.TicketID != "ticket" || got.Status != ticket.Confirmed || len(p.entries) != 0 || p.ticketWrites != 0 {
		t.Fatalf("no-op department replacement wrote state: %+v, %v, %+v", got, err, p.entries)
	}
}

func TestRejectReason(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		want         error
	}{
		{"empty", "  ", domain.ErrReasonRequired},
		{"too many runes", strings.Repeat("ก", 1001), domain.ErrInvalid},
		{"boundary", " " + strings.Repeat("ก", 1000) + " ", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, p, actor := reviewerFixture()
			got, err := s.Reject(t.Context(), actor, "report", 2, tc.reason)
			if !errors.Is(err, tc.want) || (err == nil && got.Status != report.Rejected) {
				t.Fatalf("got %+v and %v, want %v", got, err, tc.want)
			}
			if (err == nil) != (p.reportWrites == 1 && len(p.entries) == 1) {
				t.Fatalf("unexpected write counts: report %d audit %d", p.reportWrites, len(p.entries))
			}
		})
	}
}

func assertNoHook[T any](t *testing.T, hooks <-chan T) {
	t.Helper()
	select {
	case event := <-hooks:
		t.Fatalf("unexpected hook event: %+v", event)
	case <-time.After(20 * time.Millisecond):
	}
}

func TestConfirmExistingAuditAndHooks(t *testing.T) {
	for _, rollback := range []bool{false, true} {
		name := "commit"
		if rollback {
			name = "rollback"
		}
		t.Run(name, func(t *testing.T) {
			s, p, actor := reviewerFixture()
			hooks := make(chan bool, 2)
			notifications := make(chan MajorEvent, 1)
			s.reevaluate = hookFunc(func(ctx context.Context, ticketID, reportID string, revision int) {
				hooks <- p.committed.Load() && ctx.Err() == nil && ticketID == "ticket" && reportID == "report" && revision == 4
			})
			s.notify = notificationFunc(func(_ context.Context, event MajorEvent) { notifications <- event })
			if rollback {
				p.rollback = errors.New("commit failed")
			}
			_, err := s.ConfirmExisting(t.Context(), actor, "report", ConfirmExistingInput{TargetTicketID: "ticket", Confirmation: Confirmation{
				ExpectedVersion: 2, CategoryID: "category", Severity: "HIGH", DepartmentIDs: []string{"department"},
			}})
			if !errors.Is(err, p.rollback) {
				t.Fatalf("confirm = %v", err)
			}
			if rollback {
				assertNoHook(t, hooks)
				assertNoHook(t, notifications)
				return
			}
			entry := p.entries[0]
			want := map[string]bool{"targetTicketId": true, "reportTitle": false, "categoryId": false, "severity": false, "departmentIds": false}
			if !reflect.DeepEqual(entry.Details["overrides"], want) || !reflect.DeepEqual(entry.ActorRoles, []string{"REVIEWER"}) ||
				!strings.Contains(p.activities[0].Summary, "RPT-2026-00001") {
				t.Fatalf("unexpected audit or public activity: %+v %+v", entry, p.activities)
			}
			select {
			case ok := <-hooks:
				if !ok {
					t.Fatal("hook ran before commit or used the wrong metadata")
				}
			case <-time.After(time.Second):
				t.Fatal("re-evaluation hook was not dispatched")
			}
			select {
			case event := <-notifications:
				if event != (MajorEvent{Type: "CONFIRMED_EXISTING_TICKET", TicketID: "ticket", ReportID: "report"}) {
					t.Fatalf("unexpected notification: %+v", event)
				}
			case <-time.After(time.Second):
				t.Fatal("notification hook was not dispatched")
			}
		})
	}
}

type logSink chan string

func (s logSink) Write(p []byte) (int, error) { s <- string(p); return len(p), nil }

func TestDispatchRecoversPanicWithRecordIDs(t *testing.T) {
	logs := make(logSink, 1)
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	s, _, _ := reviewerFixture()
	s.dispatch(t.Context(), "ticket", "report", func(context.Context) { panic("test panic") })
	if err := s.Wait(t.Context()); err != nil {
		t.Fatalf("wait failed: %v", err)
	}
	select {
	case line := <-logs:
		for _, part := range []string{`"ticketId":"ticket"`, `"reportId":"report"`, `"panic":"test panic"`} {
			if !strings.Contains(line, part) {
				t.Fatalf("missing %s in %s", part, line)
			}
		}
	case <-time.After(time.Second):
		t.Fatal("hook panic was not logged")
	}
}

func TestDispatchNilHooksAndConcurrencyCap(t *testing.T) {
	s, p, actor := reviewerFixture()
	s.reevaluate = nil
	s.notify = nil
	if _, err := s.ConfirmExisting(t.Context(), actor, "report", ConfirmExistingInput{TargetTicketID: "ticket", Confirmation: Confirmation{
		ExpectedVersion: 2, CategoryID: "category", Severity: "HIGH", DepartmentIDs: []string{"department"},
	}}); err != nil {
		t.Fatalf("confirm with nil hooks failed: %v", err)
	}
	if err := s.Wait(t.Context()); err != nil {
		t.Fatalf("wait with nil hooks failed: %v", err)
	}
	if p.reportWrites != 1 {
		t.Fatalf("expected 1 report write, got %d", p.reportWrites)
	}

	s.hookSem = make(chan struct{}, 2)
	var active, peak atomic.Int32
	release := make(chan struct{})
	started := make(chan struct{}, 4)
	for range 4 {
		s.dispatch(t.Context(), "ticket", "report", func(context.Context) {
			cur := active.Add(1)
			for {
				prev := peak.Load()
				if cur <= prev || peak.CompareAndSwap(prev, cur) {
					break
				}
			}
			started <- struct{}{}
			<-release
			active.Add(-1)
		})
	}
	<-started
	<-started
	waitCtx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if !errors.Is(s.Wait(waitCtx), context.DeadlineExceeded) {
		t.Fatal("expected Wait to respect canceled context while hooks are running")
	}
	close(release)
	if err := s.Wait(t.Context()); err != nil {
		t.Fatalf("Wait after release failed: %v", err)
	}
	if peak.Load() > 2 {
		t.Fatalf("hook concurrency exceeded cap: peak=%d, cap=2", peak.Load())
	}
}

type stubReviewMatcher struct {
	calls      int
	candidates []report.ActiveTicketCandidate
	err        error
}

func (m *stubReviewMatcher) ListActiveMatchCandidates(context.Context) ([]report.ActiveTicketCandidate, error) {
	m.calls++
	return m.candidates, m.err
}

func TestListQueueRecalculatesLiveMatchWhenReportNumberSpecified(t *testing.T) {
	s, p, actor := reviewerFixture()
	p.latestAI = &report.AIAnalysisRun{
		ID:            "run-1",
		ReportID:      "report",
		ReportVersion: 2,
		Status:        report.AICompleted,
		Keywords:      []string{"broken", "light"},
		Embedding:     &report.Embedding{Model: "gemini-embedding-2", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}},
	}
	p.queueItems = []QueueItem{{
		ReportEntry: ReportEntry{
			ID: "report", ReportNumber: "RPT-2026-00001", Version: 2,
			Title: "Broken light", Description: "Light is out",
			Location: Location{LocationID: ptr("original"), Lat: ptr(13.85), Lng: ptr(100.56)},
		},
		LatestAiRun: ToAIAnalysisRun(*p.latestAI),
	}}
	matcher := &stubReviewMatcher{
		candidates: []report.ActiveTicketCandidate{{
			ID: "ticket-new", Title: "Broken light", Summary: "Light is out",
			LocationID: ptr("original"), Lat: ptr(13.85), Lng: ptr(100.56),
			Keywords:  []string{"broken", "light"},
			Embedding: &report.Embedding{Model: "gemini-embedding-2", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}},
		}},
	}
	s.SetMatcher(matcher)

	// Paginated queue list without reportNumber does not run matcher and leaves matchDecision nil.
	listRes, err := s.ListQueue(t.Context(), actor, QueueFilter{}, pagination.Query{Page: 1, Size: 25})
	if err != nil {
		t.Fatal(err)
	}
	if matcher.calls != 0 || listRes.Items[0].LatestAiRun.MatchDecision != nil {
		t.Fatalf("expected queue list to skip live recompute, calls=%d run=%+v", matcher.calls, listRes.Items[0].LatestAiRun)
	}

	// Single-report open with reportNumber recalculates against current Active Tickets.
	detailRes, err := s.ListQueue(t.Context(), actor, QueueFilter{ReportNumber: "RPT-2026-00001"}, pagination.Query{Page: 1, Size: 25})
	if err != nil {
		t.Fatal(err)
	}
	run := detailRes.Items[0].LatestAiRun
	if matcher.calls != 1 || run.MatchDecision == nil || *run.MatchDecision != report.AIMatched ||
		run.CandidateTicketID == nil || *run.CandidateTicketID != "ticket-new" || len(run.SimilarCandidates) != 1 {
		t.Fatalf("expected live recalculation on report open, calls=%d run=%+v", matcher.calls, run)
	}

	// Seeded run without embedding preserves stored similarCandidates.
	matched := report.AIMatched
	p.latestAI.Embedding = nil
	p.queueItems[0].LatestAiRun.MatchDecision = &matched
	p.queueItems[0].LatestAiRun.CandidateTicketID = ptr("seeded-ticket")
	p.queueItems[0].LatestAiRun.SimilarCandidates = []report.SimilarCandidate{{TicketID: "seeded-ticket", Similarity: 92}}
	seededRes, err := s.ListQueue(t.Context(), actor, QueueFilter{ReportNumber: "RPT-2026-00001"}, pagination.Query{Page: 1, Size: 25})
	if err != nil {
		t.Fatal(err)
	}
	if seededRes.Items[0].LatestAiRun.CandidateTicketID == nil || *seededRes.Items[0].LatestAiRun.CandidateTicketID != "seeded-ticket" {
		t.Fatalf("expected seeded run without embedding to preserve stored match: %+v", seededRes.Items[0].LatestAiRun)
	}
}

func TestConfirmExistingAuditsLiveRecomputedMatchOverride(t *testing.T) {
	s, p, actor := reviewerFixture()
	p.report.RequestedTargetTicketID = nil
	noMatch := report.AINoMatch
	p.latestAI = &report.AIAnalysisRun{
		ID:            "run-live-override",
		ReportID:      "report",
		ReportVersion: 2,
		Status:        report.AICompleted,
		Keywords:      []string{"broken", "light"},
		Embedding:     &report.Embedding{Model: "gemini-embedding-2", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}},
		MatchDecision: &noMatch,
	}
	s.SetMatcher(&stubReviewMatcher{
		candidates: []report.ActiveTicketCandidate{{
			ID: "ticket-live-match", Title: "Broken light", Summary: "Light is out",
			LocationID: ptr("original"), Lat: ptr(13.85), Lng: ptr(100.56),
			Keywords:  []string{"broken", "light"},
			Embedding: &report.Embedding{Model: "gemini-embedding-2", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}},
		}},
	})
	if _, err := s.ConfirmExisting(t.Context(), actor, "report", ConfirmExistingInput{
		TargetTicketID: "ticket",
		Confirmation:   Confirmation{ExpectedVersion: 2, CategoryID: "category", Severity: "HIGH", DepartmentIDs: []string{"department"}},
	}); err != nil {
		t.Fatal(err)
	}
	overrides := p.entries[0].Details["overrides"].(map[string]bool)
	if !overrides["targetTicketId"] {
		t.Fatalf("expected targetTicketId override=true when confirming different ticket from live match, got %+v", overrides)
	}
}
