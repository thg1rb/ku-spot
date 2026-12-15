package application

import (
	"context"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

var CampusMismatch = apperror.New(422, "CAMPUS_MISMATCH", "The selected records must belong to the same campus.")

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
	IsActiveDepartment(context.Context, string) (bool, error)
	ActiveCategoryName(context.Context, string) (string, bool, error)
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
	ListActiveMatchCandidates(ctx context.Context, campusID string) ([]report.ActiveTicketCandidate, error)
}

type NoopHooks struct{}

func (NoopHooks) OnTicketConfirmedReportChanged(context.Context, string, string, int) {}
func (NoopHooks) OnMajorEvent(context.Context, MajorEvent)                            {}

const maxConcurrentHooks = 32

type Service struct {
	threadChanged  func(string)
	threadPurger   interface{ Wake() }
	tickets        TicketStore
	reports        ReportStore
	queries        QueryStore
	refs           References
	tx             reports.TxManager
	numbers        reports.Numbering
	audit          reports.AuditRecorder
	reevaluate     ReevaluationHook
	reevalStore    ReevaluationStore
	summarizer     TicketSummarizer
	voidStore      VoidTicketStore
	reassignment   ReassignmentStore
	activePolicy   func(context.Context) ticket.SeverityPolicy
	splitPreviewer SplitPreviewer
	mergeStore     MergeStore
	merger         TicketMerger
	objectDeleter  ObjectDeleter
	notify         NotificationHook
	embedder       TicketEmbedHook
	matcher        ActiveTicketMatcher
	now            func() time.Time
	hookSem        chan struct{}
	hooksWG        sync.WaitGroup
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
	case actor.IsAnyAdmin():
		return report.ErrAdmin
	case !slices.Contains(actor.Roles, identity.Reviewer):
		return apperror.Forbidden
	default:
		return nil
	}
}

type Confirmation struct {
	ExpectedVersion int                 `json:"expectedVersion"`
	ReportTitle     *string             `json:"reportTitle"`
	CategoryID      string              `json:"categoryId"`
	SeverityFactors SeverityFactorInput `json:"severityFactors"`
	assessment      ticket.SeverityAssessment
	DepartmentIDs   []string `json:"departmentIds"`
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
	assessment, err := input.SeverityFactors.assessmentWithPolicy(s.SeverityPolicy(ctx))
	if err != nil || input.CategoryID == "" {
		return "", domain.ErrInvalid
	}
	input.assessment = assessment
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

func (s *Service) SetActivePolicy(fn func(context.Context) ticket.SeverityPolicy) {
	s.activePolicy = fn
}

func (s *Service) SeverityPolicy(ctx context.Context) ticket.SeverityPolicy {
	if s == nil || s.activePolicy == nil {
		return ticket.DefaultSeverityPolicy()
	}
	return s.activePolicy(ctx)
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
	if err := s.queries.RequireTicketCampus(ctx, ticketID, actorID); err != nil {
		return err
	}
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
	if run.SuggestedSeverity != nil && *run.SuggestedSeverity != string(input.assessment.Level) {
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
	precomputedRun := s.bestEffortReportMatch(ctx, reportID)
	outcome := confirmationOutcome{event: notifications.ConfirmedNew}
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.confirmLockedReport(tx, actor, reportID, target, input, title, summary, precomputedRun, &outcome)
	})
	if err != nil {
		return ConfirmResult{}, err
	}
	if target != "" {
		s.dispatchReevaluation(ctx, outcome.reevalID, outcome.ticket.ID, reportID, outcome.ticket.ReevaluationRevision)
	}
	s.dispatchTicketEmbed(ctx, outcome.ticket.ID, reportID)
	s.dispatchNotification(ctx, MajorEvent{Type: outcome.event, TicketID: outcome.ticket.ID, ReportID: reportID})
	return ConfirmResult{ReportID: reportID, TicketID: outcome.ticket.ID, TicketNumber: outcome.ticket.TicketNumber}, nil
}

func (s *Service) bestEffortReportMatch(ctx context.Context, reportID string) *report.AIAnalysisRun {
	if s.queries == nil {
		return nil
	}
	pending, err := s.reports.Find(ctx, reportID, false)
	if err != nil || pending.Status != report.PendingReview {
		return nil
	}
	return s.recomputeLatestMatch(ctx, reportID, pending)
}

func (s *Service) matchForConfirmation(ctx context.Context, precomputed *report.AIAnalysisRun, pending report.Report) *report.AIAnalysisRun {
	if precomputed != nil && precomputed.ReportVersion == pending.Version && !precomputed.IsOutdated {
		return precomputed
	}
	if s.queries != nil {
		if latest := s.recomputeLatestMatch(ctx, pending.ID, pending); latest != nil {
			return latest
		}
	}
	return precomputed
}

func (s *Service) recomputeLatestMatch(ctx context.Context, reportID string, pending report.Report) *report.AIAnalysisRun {
	run, err := s.queries.LatestAnalysis(ctx, reportID)
	if err != nil || run == nil {
		return nil
	}
	if outcome, ok := s.recomputeMatch(ctx, pending, run); ok {
		applyDomainMatchOutcome(run, outcome)
	}
	return run
}

func (s *Service) createConfirmedTicket(
	ctx context.Context, actorID, campusID string, location report.Location, input Confirmation, title, summary string, now time.Time,
) (ticket.Ticket, error) {
	title, err := domain.RequiredText(title, 200)
	if err != nil {
		return ticket.Ticket{}, err
	}
	summary, err = domain.RequiredText(summary, 5000)
	if err != nil {
		return ticket.Ticket{}, err
	}
	number, err := s.numbers.NextNumber(ctx, "TKT")
	if err != nil {
		return ticket.Ticket{}, err
	}
	t := ticket.Ticket{ID: uuid.NewString(), CampusID: campusID, TicketNumber: number, Title: title, Summary: summary,
		Status: ticket.Confirmed, CategoryID: input.CategoryID, Location: location,
		ConfirmedBy: actorID, ConfirmedAt: now, CreatedAt: now, UpdatedAt: now}
	t.SetSeverity(input.assessment)
	if err := s.tickets.Insert(ctx, t); err != nil {
		return ticket.Ticket{}, err
	}
	for _, id := range input.DepartmentIDs {
		if err := s.assignment(ctx, t.ID, id, actorID, now); err != nil {
			return ticket.Ticket{}, err
		}
	}
	return t, nil
}

func (s *Service) attachConfirmationReevaluation(ctx context.Context, t *ticket.Ticket, reportID string, now time.Time) (string, error) {
	t.ReevaluationRevision++
	t.UpdatedAt = now
	if err := s.tickets.SaveState(ctx, *t); err != nil {
		return "", err
	}
	run, err := s.createPendingReevaluation(ctx, t.ID, reportID, t.ReevaluationRevision, now)
	if err != nil {
		return "", err
	}
	return run.ID, nil
}

func (s *Service) recordConfirmation(
	ctx context.Context, actor identity.User, t ticket.Ticket, r report.Report,
	input Confirmation, latestRun *report.AIAnalysisRun, reviewedTitle, action, reportID string, event notifications.EventType,
) error {
	aiRunID, overrides := aiAuditOverrides(latestRun, r, input, t.ID)
	details := map[string]any{"ticketId": t.ID, "ticketNumber": t.TicketNumber, "reportId": r.ID, "reporterId": r.ReporterID,
		"reportTitle": reviewedTitle, "version": r.Version, "categoryId": input.CategoryID, "severity": input.assessment.Level,
		"riskScore": input.assessment.RiskScore, "safetyOverrideTriggered": input.assessment.SafetyOverrideTriggered,
		"severityFactors": input.assessment.Factors,
		"departmentIds":   input.DepartmentIDs, "requestedTargetTicketId": r.RequestedTargetTicketID, "aiRunId": aiRunID,
		"overrides": overrides}
	if aiRunID != nil && latestRun.SeverityDetails != nil {
		ai := latestRun.SeverityDetails.Factors
		got := input.assessment.Factors
		perFactor := map[string]bool{
			"safetyRisk":        got.SafetyRisk != ai.SafetyRisk,
			"operationalImpact": got.OperationalImpact != ai.OperationalImpact,
			"affectedScope":     got.AffectedScope != ai.AffectedScope,
			"urgency":           got.Urgency != ai.Urgency,
		}
		for _, changed := range perFactor {
			overrides["severityFactors"] = overrides["severityFactors"] || changed
		}
		details["aiSeverityFactors"] = ai
		details["severityFactorOverrides"] = perFactor
	}
	if action == "CONFIRM_NEW" {
		details["title"], details["summary"] = t.Title, t.Summary
		if err := s.record(ctx, actor, "TICKET", t.ID, "CREATE", details); err != nil {
			return err
		}
	}
	if err := s.record(ctx, actor, "REPORT", r.ID, action, details); err != nil {
		return err
	}
	return s.enqueueNotification(ctx, MajorEvent{Type: event, TicketID: t.ID, ReportID: reportID})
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
		if r.CampusID != "" && !actor.CanReviewCampus(r.CampusID) {
			return apperror.Forbidden
		}
		if err := domain.CheckPending(actor.ID, r, expected); err != nil {
			return err
		}
		reason, err = rejectionReason(reason)
		if err != nil {
			return err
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
	if err := s.applyAssignmentChanges(ctx, actor, t.ID, change.Added, change.Removed, now); err != nil {
		return false, err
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
		if err := s.recordDepartmentResolution(ctx, t, old, now); err != nil {
			return false, err
		}
	}
	return true, nil
}

func (s *Service) applyAssignmentChanges(ctx context.Context, actor identity.User, ticketID string, added, removed []string, now time.Time) error {
	for _, dept := range added {
		if err := s.assignment(ctx, ticketID, dept, actor.ID, now); err != nil {
			return err
		}
		if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{TicketID: ticketID, DepartmentID: &dept,
			Type: ticket.DepartmentAdded, ActorID: &actor.ID, ActorRole: "REVIEWER", Summary: "เพิ่มหน่วยงานที่รับผิดชอบ", CreatedAt: now}); err != nil {
			return err
		}
	}
	if len(removed) > 0 {
		if err := s.tickets.RemoveAssignments(ctx, ticketID, removed); err != nil {
			return err
		}
	}
	for _, dept := range removed {
		if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{TicketID: ticketID, DepartmentID: &dept,
			Type: ticket.DepartmentRemoved, ActorID: &actor.ID, ActorRole: "REVIEWER", Summary: "นำหน่วยงานออกจากเรื่องนี้", CreatedAt: now}); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) recordDepartmentResolution(ctx context.Context, t *ticket.Ticket, old ticket.TicketStatus, now time.Time) error {
	if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{TicketID: t.ID, Type: ticket.AutoResolved,
		ActorRole: "SYSTEM", OldStatus: &old, NewStatus: &t.Status, Summary: ticket.DefaultResolutionSummary, CreatedAt: now}); err != nil {
		return err
	}
	if err := s.record(ctx, identity.User{}, "TICKET", t.ID, "AUTO_RESOLVED", map[string]any{"oldStatus": old, "newStatus": t.Status}); err != nil {
		return err
	}
	return nil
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
	if err == nil {
		s.publishThreadChanges(id)
	}
	if err == nil && result.Status == ticket.Resolved {
		s.wakeThreadPurger()
		s.dispatchNotification(ctx, MajorEvent{Type: "RESOLVED", TicketID: id})
	}
	return result, err
}

func (s *Service) SetThreadPurger(purger interface{ Wake() }) { s.threadPurger = purger }

func (s *Service) wakeThreadPurger() {
	if s.threadPurger != nil {
		s.threadPurger.Wake()
	}
}

func (s *Service) dispatchReevaluation(ctx context.Context, reevalID, ticketID, reportID string, revision int) {
	if s.reevaluate != nil {
		hook := s.reevaluate
		s.dispatch(ctx, ticketID, reportID, func(ctx context.Context) {
			hook.OnTicketConfirmedReportChanged(ctx, ticketID, reportID, revision)
		})
	}
	if s.reevalStore != nil && reevalID != "" {
		s.dispatch(ctx, ticketID, reportID, func(ctx context.Context) {
			s.runReevaluation(ctx, reevalID, ticketID, revision)
		})
	}
}

func (s *Service) dispatchNotification(ctx context.Context, event MajorEvent) {
	s.dispatchNotifications(ctx, event)
}

func (s *Service) dispatchNotifications(ctx context.Context, events ...MajorEvent) {
	hook := s.notify
	if hook == nil || len(events) == 0 {
		return
	}
	s.dispatch(ctx, events[0].TicketID, events[0].ReportID, func(ctx context.Context) {
		for _, event := range events {
			hook.OnMajorEvent(ctx, event)
		}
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

type confirmationOutcome struct {
	ticket   ticket.Ticket
	reevalID string
	event    notifications.EventType
}

func (s *Service) confirmLockedReport(
	tx context.Context, actor identity.User, reportID, target string, input Confirmation, title, summary string,
	precomputedRun *report.AIAnalysisRun, outcome *confirmationOutcome,
) error {

	var err error
	t := &outcome.ticket
	if target != "" {
		*t, err = s.checkTicket(tx, target, actor.ID)
		if err != nil {
			return err
		}
		outcome.event = notifications.ConfirmedExisting
	}
	r, err := s.reports.Find(tx, reportID, true)
	if err != nil {
		return err
	}
	if r.CampusID != "" && !actor.CanReviewCampus(r.CampusID) {
		return apperror.Forbidden
	}
	if target != "" && t.CampusID != r.CampusID {
		return CampusMismatch
	}
	if err := domain.CheckPending(actor.ID, r, input.ExpectedVersion); err != nil {
		return err
	}
	reviewedTitle, err := s.confirmFields(tx, &input, r.Title)
	if err != nil {
		return err
	}
	now := s.now().UTC()
	action := "CONFIRM_EXISTING"
	if target == "" {
		action = "CONFIRM_NEW"
	}
	latestRun := s.matchForConfirmation(tx, precomputedRun, r)
	activity, err := s.confirmationActivity(tx, actor, r, reportID, target, title, summary, input, now, outcome)
	if err != nil {
		return err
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
	return s.recordConfirmation(tx, actor, *t, r, input, latestRun, reviewedTitle, action, reportID, outcome.event)
}

func (s *Service) confirmationActivity(
	tx context.Context, actor identity.User, r report.Report, reportID, target, title, summary string,
	input Confirmation, now time.Time, outcome *confirmationOutcome,
) (ticket.PublicActivityEvent, error) {
	t := &outcome.ticket
	var err error
	activity := ticket.PublicActivityEvent{ActorID: &actor.ID, ActorRole: "REVIEWER", CreatedAt: now}
	reportNumber := ""
	if r.ReportNumber != nil {
		reportNumber = *r.ReportNumber
	}
	if target == "" {
		*t, err = s.createConfirmedTicket(tx, actor.ID, r.CampusID, r.Location, input, title, summary, now)
		if err != nil {
			return ticket.PublicActivityEvent{}, err
		}
		activity.Type, activity.Summary, activity.NewStatus = ticket.TicketConfirmed, "ยืนยันเรื่องจากรายงาน "+reportNumber, &t.Status
	} else {
		outcome.reevalID, err = s.attachConfirmationReevaluation(tx, t, reportID, now)
		if err != nil {
			return ticket.PublicActivityEvent{}, err
		}
		activity.Type, activity.Summary = ticket.ReportAttached, "เพิ่มรายงาน "+reportNumber+" ในเรื่องนี้"
	}
	return activity, nil
}

func (s *Service) SetThreadPublisher(publish func(string)) { s.threadChanged = publish }

func (s *Service) publishThreadChanges(ids ...string) {
	if s.threadChanged == nil {
		return
	}
	for _, id := range ids {
		s.threadChanged(id)
	}
}
