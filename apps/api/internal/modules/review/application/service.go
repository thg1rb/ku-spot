package application

import (
	"context"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type TicketStore interface {
	Lock(context.Context, string) (ticket.Ticket, error)
	Insert(context.Context, ticket.Ticket) error
	SaveState(context.Context, ticket.Ticket) error
	Assignments(context.Context, string) ([]ticket.DepartmentAssignment, error)
	AddAssignment(context.Context, ticket.DepartmentAssignment) error
	RemoveAssignments(context.Context, string, []string) error
	AppendActivity(context.Context, ticket.PublicActivityEvent) error
}

type ReportStore interface {
	Find(context.Context, string, bool) (report.Report, error)
	SaveReview(context.Context, report.Report) error
}

type References interface {
	IsActiveLocation(context.Context, string) (bool, error)
	IsActiveDepartment(context.Context, string) (bool, error)
	IsActiveCategory(context.Context, string) (bool, error)
}

type ReevaluationHook interface {
	OnTicketConfirmedReportChanged(ctx context.Context, ticketID, reportID string, revision int)
}

type MajorEvent = notifications.Event

type NotificationHook interface {
	OnMajorEvent(context.Context, MajorEvent)
}

type TicketEmbedHook interface {
	OnTicketEmbeddingChanged(ctx context.Context, ticketID string)
}

type ActiveTicketMatcher interface {
	ListActiveMatchCandidates(ctx context.Context) ([]report.ActiveTicketCandidate, error)
}

type NoopHooks struct{}

func (NoopHooks) OnTicketConfirmedReportChanged(context.Context, string, string, int) {}
func (NoopHooks) OnMajorEvent(context.Context, MajorEvent)                            {}

const maxConcurrentHooks = 32

type Service struct {
	tickets     TicketStore
	reports     ReportStore
	queries     QueryStore
	refs        References
	tx          reports.TxManager
	numbers     reports.Numbering
	audit       reports.AuditRecorder
	reevaluate  ReevaluationHook
	reevalStore ReevaluationStore
	summarizer  TicketSummarizer
	notify      NotificationHook
	embedder    TicketEmbedHook
	matcher     ActiveTicketMatcher
	now         func() time.Time
	hookSem     chan struct{}
	hooksWG     sync.WaitGroup
}

func New(tickets TicketStore, reportsRepo ReportStore, queries QueryStore, refs References, tx reports.TxManager,
	numbers reports.Numbering, recorder reports.AuditRecorder, reevaluate ReevaluationHook, notify NotificationHook, now func() time.Time) *Service {
	return &Service{tickets: tickets, reports: reportsRepo, queries: queries, refs: refs, tx: tx,
		numbers: numbers, audit: recorder, reevaluate: reevaluate, notify: notify, now: now,
		hookSem: make(chan struct{}, maxConcurrentHooks)}
}

func (s *Service) SetTicketEmbedder(hook TicketEmbedHook) {
	s.embedder = hook
}

func (s *Service) SetMatcher(matcher ActiveTicketMatcher) {
	s.matcher = matcher
}

func authorize(actor identity.User) error {
	switch {
	case !actor.IsActive || actor.ID == "":
		return apperror.Unauthenticated
	case slices.Contains(actor.Roles, identity.Administrator):
		return report.ErrAdmin
	case !slices.Contains(actor.Roles, identity.Reviewer):
		return apperror.Forbidden
	default:
		return nil
	}
}

type Confirmation struct {
	ExpectedVersion int             `json:"expectedVersion"`
	ReportTitle     *string         `json:"reportTitle"`
	CategoryID      string          `json:"categoryId"`
	Severity        ticket.Severity `json:"severity"`
	DepartmentIDs   []string        `json:"departmentIds"`
}

type ConfirmNewInput struct {
	Confirmation
	Title   string `json:"title"`
	Summary string `json:"summary"`
}

type ConfirmExistingInput struct {
	Confirmation
	TargetTicketID string `json:"targetTicketId"`
}

type ConfirmResult struct {
	ReportID     string `json:"reportId"`
	TicketID     string `json:"ticketId"`
	TicketNumber string `json:"ticketNumber"`
}

type ReportResult struct {
	ReportID string        `json:"reportId"`
	Status   report.Status `json:"status"`
	Version  int           `json:"version"`
}

type DepartmentResult struct {
	TicketID   string              `json:"ticketId"`
	Status     ticket.TicketStatus `json:"status"`
	ResolvedAt *time.Time          `json:"resolvedAt"`
}

func (s *Service) confirmFields(ctx context.Context, input *Confirmation, fallback string) (string, error) {
	title := fallback
	if input.ReportTitle != nil {
		var err error
		title, err = domain.RequiredText(*input.ReportTitle, 200)
		if err != nil {
			return "", err
		}
	}
	if !input.Severity.Valid() || input.CategoryID == "" {
		return "", domain.ErrInvalid
	}
	ids, err := ticket.DistinctDepartments(input.DepartmentIDs)
	if err != nil {
		return "", err
	}
	input.DepartmentIDs = ids
	active, err := s.refs.IsActiveCategory(ctx, input.CategoryID)
	if err != nil {
		return "", err
	}
	if !active {
		return "", domain.ErrCategoryUnavailable
	}
	return title, s.validateDepartments(ctx, ids)
}

func (s *Service) validateDepartments(ctx context.Context, ids []string) error {
	for _, id := range ids {
		active, err := s.refs.IsActiveDepartment(ctx, id)
		if err != nil {
			return err
		}
		if !active {
			return domain.ErrDepartmentUnavailable
		}
	}
	return nil
}

func (s *Service) checkTicket(ctx context.Context, id, actorID string) (ticket.Ticket, error) {
	t, err := s.tickets.Lock(ctx, id)
	if err != nil {
		return t, err
	}
	if err := t.RequireActive(); err != nil {
		return t, err
	}
	return t, s.checkTicketSoD(ctx, id, actorID)
}

func (s *Service) checkTicketSoD(ctx context.Context, ticketID, actorID string) error {
	ids, err := s.queries.ConfirmedReporterIDs(ctx, ticketID)
	if err != nil {
		return err
	}
	return domain.CheckTicketSoD(actorID, ids)
}

func (s *Service) assignment(ctx context.Context, ticketID, departmentID, actorID string, now time.Time) error {
	return s.tickets.AddAssignment(ctx, ticket.DepartmentAssignment{
		TicketID: ticketID, DepartmentID: departmentID, AssignedBy: actorID, AssignedAt: now,
	})
}

func (s *Service) record(ctx context.Context, actor identity.User, entity, id, action string, details map[string]any) error {
	entry := audit.Entry{EntityType: entity, EntityID: id, Action: action, ActorType: "SYSTEM", Details: details}
	if actor.ID != "" {
		entry.ActorType, entry.ActorUserID, entry.DepartmentID = "USER", &actor.ID, actor.DepartmentID
		for _, role := range actor.Roles {
			entry.ActorRoles = append(entry.ActorRoles, string(role))
		}
	}
	return s.audit.Record(ctx, entry)
}

func sameIDSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for _, id := range a {
		if !slices.Contains(b, id) {
			return false
		}
	}
	return true
}

func aiAuditOverrides(run *report.AIAnalysisRun, r report.Report, input Confirmation, targetTicketID string) (any, map[string]bool) {
	overrides := map[string]bool{
		"categoryId":     false,
		"severity":       false,
		"departmentIds":  false,
		"reportTitle":    false,
		"targetTicketId": r.RequestedTargetTicketID != nil && *r.RequestedTargetTicketID != targetTicketID,
	}
	if run == nil || run.IsOutdated || run.ReportVersion != r.Version || run.Status != report.AICompleted {
		return nil, overrides
	}
	if run.SuggestedCategoryID != nil && *run.SuggestedCategoryID != input.CategoryID {
		overrides["categoryId"] = true
	}
	if run.SuggestedSeverity != nil && *run.SuggestedSeverity != string(input.Severity) {
		overrides["severity"] = true
	}
	if recommended := run.DepartmentIDs(); len(recommended) > 0 && !sameIDSet(recommended, input.DepartmentIDs) {
		overrides["departmentIds"] = true
	}
	if run.MatchDecision != nil && *run.MatchDecision == report.AIMatched &&
		run.CandidateTicketID != nil && *run.CandidateTicketID != targetTicketID {
		overrides["targetTicketId"] = true
	}
	return run.ID, overrides
}

func (s *Service) confirm(ctx context.Context, actor identity.User, reportID, target string, input Confirmation, title, summary string) (ConfirmResult, error) {
	if err := authorize(actor); err != nil {
		return ConfirmResult{}, err
	}
	var precomputedRun *report.AIAnalysisRun
	if s.queries != nil {
		if preReport, err := s.reports.Find(ctx, reportID, false); err == nil && preReport.Status == report.PendingReview {
			if run, err := s.queries.LatestAnalysis(ctx, reportID); err == nil && run != nil {
				precomputedRun = run
				if outcome, ok := s.recomputeMatch(ctx, preReport, run); ok {
					applyDomainMatchOutcome(precomputedRun, outcome)
				}
			}
		}
	}
	var (
		t        ticket.Ticket
		reevalID string
	)
	event := notifications.ConfirmedNew
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		var err error
		if target != "" {
			t, err = s.checkTicket(tx, target, actor.ID)
			if err != nil {
				return err
			}
			event = notifications.ConfirmedExisting
		}
		r, err := s.reports.Find(tx, reportID, true)
		if err != nil {
			return err
		}
		if err := domain.CheckPending(actor.ID, r, input.ExpectedVersion); err != nil {
			return err
		}
		reviewedTitle, err := s.confirmFields(tx, &input, r.Title)
		if err != nil {
			return err
		}
		now := s.now().UTC()
		activity := ticket.PublicActivityEvent{ActorID: &actor.ID, ActorRole: "REVIEWER", CreatedAt: now}
		action := "CONFIRM_EXISTING"
		reportNumber := ""
		if r.ReportNumber != nil {
			reportNumber = *r.ReportNumber
		}
		latestRun := precomputedRun
		if (latestRun == nil || latestRun.ReportVersion != r.Version || latestRun.IsOutdated) && s.queries != nil {
			if run, err := s.queries.LatestAnalysis(tx, r.ID); err == nil && run != nil {
				latestRun = run
				if outcome, ok := s.recomputeMatch(tx, r, latestRun); ok {
					applyDomainMatchOutcome(latestRun, outcome)
				}
			}
		}
		if target == "" {
			title, err = domain.RequiredText(title, 200)
			if err != nil {
				return err
			}
			summary, err = domain.RequiredText(summary, 5000)
			if err != nil {
				return err
			}
			number, err := s.numbers.NextNumber(tx, "TKT")
			if err != nil {
				return err
			}
			t = ticket.Ticket{ID: uuid.NewString(), TicketNumber: number, Title: title, Summary: summary,
				Status: ticket.Confirmed, CategoryID: input.CategoryID, Severity: input.Severity, Location: r.Location,
				ConfirmedBy: actor.ID, ConfirmedAt: now, CreatedAt: now, UpdatedAt: now}
			if err := s.tickets.Insert(tx, t); err != nil {
				return err
			}
			for _, id := range input.DepartmentIDs {
				if err := s.assignment(tx, t.ID, id, actor.ID, now); err != nil {
					return err
				}
			}
			action = "CONFIRM_NEW"
			activity.Type, activity.Summary, activity.NewStatus = ticket.TicketConfirmed, "ยืนยันเรื่องจากรายงาน "+reportNumber, &t.Status
		} else {
			t.ReevaluationRevision++
			t.UpdatedAt = now
			if err := s.tickets.SaveState(tx, t); err != nil {
				return err
			}
			run, err := s.createPendingReevaluation(tx, t.ID, reportID, t.ReevaluationRevision, now)
			if err != nil {
				return err
			}
			reevalID = run.ID
			activity.Type, activity.Summary = ticket.ReportAttached, "เพิ่มรายงาน "+reportNumber+" ในเรื่องนี้"
		}
		r.Status, r.TicketID, r.AIGeneratedTitle = report.Confirmed, &t.ID, &reviewedTitle
		r.ReviewedBy, r.ReviewedAt, r.UpdatedAt = &actor.ID, &now, now
		if err := s.reports.SaveReview(tx, r); err != nil {
			return err
		}
		activity.TicketID = t.ID
		if err := s.tickets.AppendActivity(tx, activity); err != nil {
			return err
		}
		aiRunID, overrides := aiAuditOverrides(latestRun, r, input, t.ID)
		details := map[string]any{"ticketId": t.ID, "ticketNumber": t.TicketNumber, "reportId": r.ID, "reporterId": r.ReporterID,
			"reportTitle": reviewedTitle, "version": r.Version, "categoryId": input.CategoryID, "severity": input.Severity,
			"departmentIds": input.DepartmentIDs, "requestedTargetTicketId": r.RequestedTargetTicketID, "aiRunId": aiRunID,
			"overrides": overrides}
		if target == "" {
			details["title"], details["summary"] = title, summary
			if err := s.record(tx, actor, "TICKET", t.ID, "CREATE", details); err != nil {
				return err
			}
		}
		if err := s.record(tx, actor, "REPORT", r.ID, action, details); err != nil {
			return err
		}
		return s.enqueueNotification(tx, MajorEvent{Type: event, TicketID: t.ID, ReportID: reportID})
	})
	if err != nil {
		return ConfirmResult{}, err
	}
	if target != "" {
		s.dispatchReevaluation(ctx, reevalID, t.ID, reportID, t.ReevaluationRevision)
	}
	s.dispatchTicketEmbed(ctx, t.ID, reportID)
	s.dispatchNotification(ctx, MajorEvent{Type: event, TicketID: t.ID, ReportID: reportID})
	return ConfirmResult{ReportID: reportID, TicketID: t.ID, TicketNumber: t.TicketNumber}, nil
}

func (s *Service) ConfirmNew(ctx context.Context, actor identity.User, id string, in ConfirmNewInput) (ConfirmResult, error) {
	return s.confirm(ctx, actor, id, "", in.Confirmation, in.Title, in.Summary)
}

func (s *Service) ConfirmExisting(ctx context.Context, actor identity.User, id string, in ConfirmExistingInput) (ConfirmResult, error) {
	if in.TargetTicketID == "" {
		return ConfirmResult{}, domain.ErrInvalid
	}
	return s.confirm(ctx, actor, id, in.TargetTicketID, in.Confirmation, "", "")
}

func (s *Service) Reject(ctx context.Context, actor identity.User, id string, expected int, reason string) (ReportResult, error) {
	if err := authorize(actor); err != nil {
		return ReportResult{}, err
	}
	event := MajorEvent{Type: notifications.ReportRejected, ReportID: id}
	var result ReportResult
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		r, err := s.reports.Find(tx, id, true)
		if err != nil {
			return err
		}
		if err := domain.CheckPending(actor.ID, r, expected); err != nil {
			return err
		}
		reason = strings.TrimSpace(reason)
		if reason == "" {
			return domain.ErrReasonRequired
		}
		if strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 1000 {
			return domain.ErrInvalid
		}
		now := s.now().UTC()
		r.Status, r.RejectionReason, r.ReviewedBy, r.ReviewedAt, r.UpdatedAt = report.Rejected, &reason, &actor.ID, &now, now
		if err := s.reports.SaveReview(tx, r); err != nil {
			return err
		}
		result = ReportResult{id, r.Status, r.Version}
		if err := s.record(tx, actor, "REPORT", id, "REJECT", map[string]any{
			"reporterId": r.ReporterID, "reason": reason, "version": r.Version,
		}); err != nil {
			return err
		}
		return s.enqueueNotification(tx, event)
	})
	if err == nil {
		s.dispatchNotification(ctx, event)
	}
	return result, err
}

type Correction struct {
	ReportTitle *string
	Description string
	Location    report.Location
}

func reportSnapshot(r report.Report) map[string]any {
	return map[string]any{"version": r.Version, "reportTitle": r.AIGeneratedTitle, "description": r.Description,
		"location": ToLocation(r.Location)}
}

func (s *Service) Correct(ctx context.Context, actor identity.User, id string, in Correction) (ReportResult, error) {
	if err := authorize(actor); err != nil {
		return ReportResult{}, err
	}
	var (
		result   ReportResult
		t        ticket.Ticket
		reevalID string
	)
	changed := false
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		r, err := s.reports.Find(tx, id, false)
		if err != nil {
			return err
		}
		if r.Status != report.Confirmed || r.TicketID == nil {
			return report.ErrTransition
		}
		t, err = s.tickets.Lock(tx, *r.TicketID)
		if err != nil {
			return err
		}
		if err := t.RequireActive(); err != nil {
			return err
		}
		r, err = s.reports.Find(tx, id, true)
		if err != nil {
			return err
		}
		if r.Status != report.Confirmed || r.TicketID == nil || *r.TicketID != t.ID {
			return report.ErrTransition
		}
		if err := domain.CheckReportSoD(actor.ID, r.ReporterID); err != nil {
			return err
		}
		if err := s.checkTicketSoD(tx, t.ID, actor.ID); err != nil {
			return err
		}
		previous := r
		previousLocationID := r.Location.ID
		r.Description, r.Location = in.Description, in.Location
		if in.ReportTitle != nil {
			title, err := domain.RequiredText(*in.ReportTitle, 200)
			if err != nil {
				return err
			}
			r.AIGeneratedTitle = &title
		}
		if err := r.ValidateContent(false); err != nil {
			return err
		}
		result = ReportResult{id, r.Status, r.Version}
		if reflect.DeepEqual(previous.AIGeneratedTitle, r.AIGeneratedTitle) &&
			previous.Description == r.Description && reflect.DeepEqual(previous.Location, r.Location) {
			return nil
		}
		if r.Location.ID != nil && (previousLocationID == nil || *previousLocationID != *r.Location.ID) {
			active, err := s.refs.IsActiveLocation(tx, *r.Location.ID)
			if err != nil {
				return err
			}
			if !active {
				return report.ErrLocationUnavailable
			}
		}
		now := s.now().UTC()
		changed = true
		r.Version++
		r.UpdatedAt = now
		t.ReevaluationRevision++
		t.UpdatedAt = now
		if err := s.reports.SaveReview(tx, r); err != nil {
			return err
		}
		if err := s.tickets.SaveState(tx, t); err != nil {
			return err
		}
		run, err := s.createPendingReevaluation(tx, t.ID, id, t.ReevaluationRevision, now)
		if err != nil {
			return err
		}
		reevalID = run.ID
		result = ReportResult{id, r.Status, r.Version}
		return s.record(tx, actor, "REPORT", id, "CORRECT_CONFIRMED", map[string]any{
			"reporterId": r.ReporterID, "ticketId": t.ID, "before": reportSnapshot(previous), "after": reportSnapshot(r),
		})
	})
	if err == nil && changed {
		s.dispatchReevaluation(ctx, reevalID, t.ID, id, t.ReevaluationRevision)
		s.dispatchTicketEmbed(ctx, t.ID, id)
	}
	return result, err
}

func (s *Service) applyDepartmentReplacement(ctx context.Context, actor identity.User, t *ticket.Ticket, desired []string, now time.Time) (bool, error) {
	ids, err := ticket.DistinctDepartments(desired)
	if err != nil {
		return false, err
	}
	current, err := s.tickets.Assignments(ctx, t.ID)
	if err != nil {
		return false, err
	}
	change, err := t.PlanReplacement(current, ids)
	if err != nil {
		return false, err
	}
	if len(change.Added) == 0 && len(change.Removed) == 0 && !change.AutoResolve {
		return false, nil
	}
	if err := s.validateDepartments(ctx, change.Added); err != nil {
		return false, err
	}
	for _, dept := range change.Added {
		if err := s.assignment(ctx, t.ID, dept, actor.ID, now); err != nil {
			return false, err
		}
		if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{TicketID: t.ID, DepartmentID: &dept,
			Type: ticket.DepartmentAdded, ActorID: &actor.ID, ActorRole: "REVIEWER", Summary: "เพิ่มหน่วยงานที่รับผิดชอบ", CreatedAt: now}); err != nil {
			return false, err
		}
	}
	if len(change.Removed) > 0 {
		if err := s.tickets.RemoveAssignments(ctx, t.ID, change.Removed); err != nil {
			return false, err
		}
	}
	for _, dept := range change.Removed {
		if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{TicketID: t.ID, DepartmentID: &dept,
			Type: ticket.DepartmentRemoved, ActorID: &actor.ID, ActorRole: "REVIEWER", Summary: "นำหน่วยงานออกจากเรื่องนี้", CreatedAt: now}); err != nil {
			return false, err
		}
	}
	before := make([]string, 0, len(current))
	for _, a := range current {
		before = append(before, a.DepartmentID)
	}
	if err := s.record(ctx, actor, "TICKET", t.ID, "UPDATE_DEPARTMENTS", map[string]any{
		"before": before, "after": ids, "added": append([]string{}, change.Added...), "removed": append([]string{}, change.Removed...),
	}); err != nil {
		return false, err
	}
	old := t.Status
	remaining := slices.DeleteFunc(current, func(a ticket.DepartmentAssignment) bool {
		return !slices.Contains(ids, a.DepartmentID)
	})
	if change.AutoResolve && t.ResolveCompleted(remaining, now) {
		if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{TicketID: t.ID, Type: ticket.AutoResolved,
			ActorRole: "SYSTEM", OldStatus: &old, NewStatus: &t.Status, Summary: ticket.DefaultResolutionSummary, CreatedAt: now}); err != nil {
			return false, err
		}
		if err := s.record(ctx, identity.User{}, "TICKET", t.ID, "AUTO_RESOLVED", map[string]any{"oldStatus": old, "newStatus": t.Status}); err != nil {
			return false, err
		}
	}
	return true, nil
}

func (s *Service) ReplaceDepartments(ctx context.Context, actor identity.User, id string, desired []string) (DepartmentResult, error) {
	if err := authorize(actor); err != nil {
		return DepartmentResult{}, err
	}
	var result DepartmentResult
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		t, err := s.checkTicket(tx, id, actor.ID)
		if err != nil {
			return err
		}
		now := s.now().UTC()
		changed, err := s.applyDepartmentReplacement(tx, actor, &t, desired, now)
		if err != nil {
			return err
		}
		if !changed {
			result = DepartmentResult{id, t.Status, t.ResolvedAt}
			return nil
		}
		t.UpdatedAt = now
		if err := s.tickets.SaveState(tx, t); err != nil {
			return err
		}
		result = DepartmentResult{id, t.Status, t.ResolvedAt}
		if t.Status == ticket.Resolved {
			return s.enqueueNotification(tx, MajorEvent{Type: notifications.Resolved, TicketID: id})
		}
		return nil
	})
	if err == nil && result.Status == ticket.Resolved {
		s.dispatchNotification(ctx, MajorEvent{Type: "RESOLVED", TicketID: id})
	}
	return result, err
}

func (s *Service) dispatchReevaluation(ctx context.Context, reevalID, ticketID, reportID string, revision int) {
	if s.reevaluate != nil {
		hook := s.reevaluate
		s.dispatch(ctx, ticketID, reportID, func(ctx context.Context) {
			hook.OnTicketConfirmedReportChanged(ctx, ticketID, reportID, revision)
		})
	}
	if s.reevalStore != nil && s.summarizer != nil && reevalID != "" {
		s.dispatch(ctx, ticketID, reportID, func(ctx context.Context) {
			s.runReevaluation(ctx, reevalID, ticketID, revision)
		})
	}
}

func (s *Service) dispatchNotification(ctx context.Context, event MajorEvent) {
	hook := s.notify
	if hook == nil {
		return
	}
	s.dispatch(ctx, event.TicketID, event.ReportID, func(ctx context.Context) {
		hook.OnMajorEvent(ctx, event)
	})
}

func (s *Service) dispatchTicketEmbed(ctx context.Context, ticketID, reportID string) {
	hook := s.embedder
	if hook == nil || ticketID == "" {
		return
	}
	s.dispatch(ctx, ticketID, reportID, func(ctx context.Context) {
		hook.OnTicketEmbeddingChanged(ctx, ticketID)
	})
}

func (s *Service) dispatch(ctx context.Context, ticketID, reportID string, hook func(context.Context)) {
	if hook == nil {
		return
	}
	sem := s.hookSem
	s.hooksWG.Add(1)
	go func() {
		defer s.hooksWG.Done()
		hookCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
		defer cancel()
		if sem != nil {
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-hookCtx.Done():
				slog.Warn("review post-commit hook skipped due to concurrency limit timeout", "ticketId", ticketID, "reportId", reportID)
				return
			}
		}
		defer func() {
			if value := recover(); value != nil {
				slog.Error("review post-commit hook panicked", "ticketId", ticketID, "reportId", reportID, "panic", value)
			}
		}()
		hook(hookCtx)
	}()
}

// Wait blocks until all in-flight post-commit hooks complete or ctx is canceled.
func (s *Service) Wait(ctx context.Context) error {
	done := make(chan struct{})
	go func() {
		s.hooksWG.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *Service) enqueueNotification(ctx context.Context, event MajorEvent) error {
	if hook, ok := s.notify.(interface {
		Enqueue(context.Context, MajorEvent) error
	}); ok {
		return hook.Enqueue(ctx, event)
	}
	return nil
}
