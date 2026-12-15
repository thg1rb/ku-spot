package application

import (
	"context"
	feedback "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type Store interface {
	Readers
	Lock(context.Context, string) (domain.Ticket, error)
	LockStatusForShare(context.Context, string) (domain.TicketStatus, error)
	Assignments(context.Context, string) ([]domain.DepartmentAssignment, error)
	SaveState(context.Context, domain.Ticket) error
	AppendActivity(context.Context, domain.PublicActivityEvent) error
	SaveCompletion(context.Context, domain.DepartmentAssignment) error
	SaveEvidence(context.Context, string, []media.PublicEvidenceImage) error
	SetAffected(context.Context, string, string, bool) (int64, error)
}

type EvidenceBinder interface {
	BindToActivity(context.Context, string, string, []string) ([]media.PublicEvidenceImage, error)
}

type NotificationHook interface {
	Enqueue(context.Context, notifications.Event) error
	OnMajorEvent(context.Context, notifications.Event)
}

type NoopNotification struct{}

func (NoopNotification) Enqueue(context.Context, notifications.Event) error { return nil }
func (NoopNotification) OnMajorEvent(context.Context, notifications.Event)  {}

type Service struct {
	threadChanged  func(string)
	threadSessions ThreadSessions
	threadPurger   interface{ Wake() }
	feedback       FeedbackReader
	readers        Readers
	store          Store
	tx             reports.TxManager
	audit          reports.AuditRecorder
	media          EvidenceBinder
	notify         NotificationHook
	now            func() time.Time
	slots          chan struct{}
	pending        sync.WaitGroup
}

func New(store Store, tx reports.TxManager, recorder reports.AuditRecorder, media EvidenceBinder,
	notify NotificationHook, now func() time.Time) *Service {
	return &Service{readers: store, store: store, tx: tx, audit: recorder, media: media, notify: notify, now: now, slots: make(chan struct{}, 32)}
}

type FeedbackReader interface {
	Public(context.Context, string, *identity.User) (feedback.Aggregate, bool, *feedback.Submission, error)
}

func (s *Service) SetFeedbackReader(reader FeedbackReader) { s.feedback = reader }

func (s *Service) Readers() Readers { return s.readers }

func authenticated(actor identity.User) error {
	if !actor.IsActive || actor.ID == "" {
		return apperror.Unauthenticated
	}
	if actor.IsAnyAdmin() {
		return report.ErrAdmin
	}
	return nil
}

func staff(actor identity.User) error {
	if err := authenticated(actor); err != nil {
		return err
	}
	if actor.DepartmentID == nil || !slices.Contains(actor.Roles, identity.Staff) {
		return apperror.Forbidden
	}
	return nil
}

func (s *Service) ListDepartment(ctx context.Context, actor identity.User, f Filter, p pagination.Query) (DepartmentList, error) {
	if err := staff(actor); err != nil {
		return DepartmentList{}, err
	}
	return s.readers.ListDepartment(ctx, actor, f, p)
}

func (s *Service) DepartmentDetail(ctx context.Context, actor identity.User, number string) (DepartmentDetail, error) {
	if err := staff(actor); err != nil {
		return DepartmentDetail{}, err
	}
	t, err := s.readers.FindDetail(ctx, number)
	if err != nil {
		return DepartmentDetail{}, err
	}
	myIndex := slices.IndexFunc(t.Departments, func(a Department) bool { return a.DepartmentID == *actor.DepartmentID })
	if myIndex < 0 {
		return DepartmentDetail{}, domain.ErrUnassigned
	}
	mine := t.Departments[myIndex]
	self, err := s.readers.IsConfirmedReporter(ctx, t.ID, actor.ID)
	if err != nil {
		return DepartmentDetail{}, err
	}
	if self {
		return DepartmentDetail{}, domain.ErrSeparationOfDuties
	}
	last := !mine.IsCompleted
	for i, d := range t.Departments {
		if i != myIndex && !d.IsCompleted {
			last = false
		}
	}
	return DepartmentDetail{TicketDetail: t, SeverityAssessment: t.SavedSeverityAssessment, MyAssignment: mine,
		IsLastIncompleteDepartment: last, ConfirmedReportCount: t.ReportCount}, nil
}

func (s *Service) PublicDetail(ctx context.Context, viewer *identity.User, number string) (PublicDetail, error) {
	t, err := s.readers.FindDetail(ctx, number)
	if err != nil {
		return PublicDetail{}, err
	}
	linked, err := s.readers.PublicReports(ctx, t.ID)
	if err != nil {
		return PublicDetail{}, err
	}
	result := PublicDetail{TicketDetail: t, Category: Category{ID: t.CategoryID, Name: t.CategoryName}, Reports: linked}
	if t.Status == domain.Resolved && s.feedback != nil {
		aggregate, canSubmit, own, feedbackErr := s.feedback.Public(ctx, t.ID, viewer)
		if feedbackErr != nil {
			return PublicDetail{}, feedbackErr
		}
		result.FeedbackAggregate, result.ViewerCanSubmitFeedback, result.ViewerFeedback = &aggregate, canSubmit, own
	}
	if viewer == nil || authenticated(*viewer) != nil {
		return result, nil
	}
	result.ViewerHasMarkedAffected, err = s.readers.IsMarked(ctx, t.ID, viewer.ID)
	if err != nil || !domain.IsActive(t.Status) {
		return result, err
	}
	if err := s.setPublicViewerCapabilities(ctx, viewer, t, &result); err != nil {
		return PublicDetail{}, err
	}
	return result, nil
}

func (s *Service) setPublicViewerCapabilities(ctx context.Context, viewer *identity.User, t TicketDetail, result *PublicDetail) error {
	reviewer := viewer.CanReviewCampus(t.CampusID) || (t.CampusID == "" && slices.Contains(viewer.Roles, identity.Reviewer))
	assigned := staff(*viewer) == nil && slices.ContainsFunc(t.Departments, func(d Department) bool { return d.DepartmentID == *viewer.DepartmentID })
	if !reviewer && !assigned {
		return nil
	}
	self, err := s.readers.IsConfirmedReporter(ctx, t.ID, viewer.ID)
	if err != nil {
		return err
	}
	result.ViewerCanManageAsReviewer = reviewer && !self
	result.ViewerCanOperateAsDepartment = assigned && !self
	return nil
}

type Affected struct {
	TicketID      string `json:"ticketId"`
	Marked        bool   `json:"marked"`
	AffectedCount int64  `json:"affectedCount"`
}

func (s *Service) Affected(ctx context.Context, actor identity.User, id string, mark bool) (Affected, error) {
	if err := authenticated(actor); err != nil {
		return Affected{}, err
	}
	result := Affected{TicketID: id, Marked: mark}
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		status, err := s.store.LockStatusForShare(tx, id)
		if err != nil {
			return err
		}
		if err := (domain.Ticket{Status: status}).RequireActive(); err != nil {
			return err
		}
		result.AffectedCount, err = s.store.SetAffected(tx, id, actor.ID, mark)
		return err
	})
	return result, err
}

type ThreadSessions interface {
	RecordSessionClosed(context.Context, string, identity.User, time.Time) error
}

func (s *Service) SetThreadPublisher(publish func(string)) { s.threadChanged = publish }

func (s *Service) SetThreadHooks(sessions ThreadSessions, purger interface{ Wake() }) {
	s.threadSessions, s.threadPurger = sessions, purger
}

type Operation string

const (
	Start        Operation = "START_TICKET"
	Resume       Operation = "RESUME_TICKET"
	RecordAction Operation = "DEPARTMENT_ACTION"
	Complete     Operation = "DEPARTMENT_COMPLETED"
	UndoComplete Operation = "DEPARTMENT_COMPLETION_REVERTED"
)

var ErrValidation = apperror.New(422, "VALIDATION_ERROR", "Provide valid operation text and staged evidence images.")

type OperationResult struct {
	Ticket       DepartmentDetail
	Activity     Activity
	AutoResolved bool
}

func (s *Service) Operate(ctx context.Context, actor identity.User, id string, op Operation, text string, ids []string) (OperationResult, error) {
	if err := staff(actor); err != nil {
		return OperationResult{}, err
	}
	text = strings.TrimSpace(text)
	requiresText := op == RecordAction || op == UndoComplete
	if strings.ContainsRune(text, 0) || utf8.RuneCountInString(text) > 2000 ||
		(requiresText && text == "") || (op == UndoComplete && len(ids) > 0) {
		return OperationResult{}, ErrValidation
	}
	var result OperationResult
	var notification notifications.Event
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.operateLockedTicket(tx, actor, id, op, text, ids, &result, &notification)
	})
	if err == nil && (op == Resume || result.AutoResolved) && s.threadChanged != nil {
		s.threadChanged(id)
	}
	if err == nil && result.AutoResolved && s.threadPurger != nil {
		s.threadPurger.Wake()
	}
	if err == nil && notification.Type != "" && s.notify != nil {
		s.dispatch(ctx, notification)
	}
	return result, err
}

func (s *Service) operateLockedTicket(
	tx context.Context, actor identity.User, id string, op Operation, text string, ids []string,
	result *OperationResult, notification *notifications.Event,
) error {

	t, my, err := s.loadDepartmentOperation(tx, actor, id)
	if err != nil {
		return err
	}
	now := s.now().UTC()
	old := t.Status
	event, summary, auditDetails, err := s.applyDepartmentOperation(tx, actor, &t, my, op, text, now)
	if err != nil {
		return err
	}
	current := t.Status
	activityID := uuid.NewString()
	if err := s.recordDepartmentActivity(tx, actor, id, activityID, old, current, event, summary, ids, now); err != nil {
		return err
	}
	if op == Complete {
		updated, err := s.store.Assignments(tx, id)
		if err != nil {
			return err
		}
		result.AutoResolved = t.ResolveCompleted(updated, now)
	}
	if err := s.record(tx, id, string(op), actor, old, current, activityID, ids, result.AutoResolved, auditDetails); err != nil {
		return err
	}
	if result.AutoResolved {
		if err := s.recordOperationResolution(tx, id, current, t.Status, now); err != nil {
			return err
		}
	}
	t.UpdatedAt = now
	if err := s.store.SaveState(tx, t); err != nil {
		return err
	}
	switch {
	case result.AutoResolved:
		*notification = notifications.Event{Type: notifications.Resolved, TicketID: id}
	case op == RecordAction:
		*notification = notifications.Event{Type: notifications.DepartmentAction, TicketID: id, ActivityID: activityID}
	}
	if err := s.enqueueOperationNotification(tx, *notification); err != nil {
		return err
	}
	return s.loadOperationResult(tx, actor, t.TicketNumber, activityID, result)
}

func (s *Service) enqueueOperationNotification(ctx context.Context, event notifications.Event) error {
	if event.Type == "" || s.notify == nil {
		return nil
	}
	return s.notify.Enqueue(ctx, event)
}

func (s *Service) loadDepartmentOperation(ctx context.Context, actor identity.User, id string) (domain.Ticket, domain.DepartmentAssignment, error) {
	t, err := s.store.Lock(ctx, id)
	if err != nil {
		return domain.Ticket{}, domain.DepartmentAssignment{}, err
	}
	assignments, err := s.store.Assignments(ctx, id)
	if err != nil {
		return domain.Ticket{}, domain.DepartmentAssignment{}, err
	}
	self, err := s.store.IsConfirmedReporter(ctx, id, actor.ID)
	if err != nil {
		return domain.Ticket{}, domain.DepartmentAssignment{}, err
	}
	my, err := t.CheckDepartment(*actor.DepartmentID, assignments, self)
	if err != nil {
		return domain.Ticket{}, domain.DepartmentAssignment{}, err
	}
	return t, my, nil
}

func (s *Service) applyDepartmentOperation(
	ctx context.Context, actor identity.User, t *domain.Ticket, my domain.DepartmentAssignment,
	op Operation, text string, now time.Time,
) (domain.PublicActivityType, string, map[string]any, error) {
	var err error
	event := domain.StatusChanged
	var auditDetails map[string]any
	switch op {
	case Start:
		err = t.Start(now)
		text = "เริ่มดำเนินการ"
	case Resume:
		err = t.Resume(now)
		text = "กลับมาดำเนินการ"
	case RecordAction:
		err = t.RequireStatus(domain.InProgress)
		event = domain.DepartmentAction
	case Complete:
		var note *string
		if text != "" {
			note = &text
		}
		err = t.Complete(&my, actor.ID, note, now)
		if err == nil {
			err = s.store.SaveCompletion(ctx, my)
		}
		event = domain.DepartmentCompleted
		if text == "" {
			text = "หน่วยงานยืนยันการดำเนินการเสร็จสิ้น"
		}
	case UndoComplete:
		auditDetails = map[string]any{
			"reason":              text,
			"previousCompletedAt": my.CompletedAt,
			"previousCompletedBy": my.CompletedBy,
		}
		err = t.UndoCompletion(&my)
		if err == nil {
			err = s.store.SaveCompletion(ctx, my)
		}
		event = domain.DepartmentCompletionReverted
	default:
		return event, text, nil, apperror.Invalid
	}
	if err != nil {
		return event, text, nil, err
	}
	if op == Resume && s.threadSessions != nil {
		if err := s.threadSessions.RecordSessionClosed(ctx, t.ID, actor, now); err != nil {
			return event, text, nil, err
		}
	}
	return event, text, auditDetails, nil
}

func (s *Service) recordDepartmentActivity(
	ctx context.Context, actor identity.User, id, activityID string, old, current domain.TicketStatus,
	event domain.PublicActivityType, summary string, ids []string, now time.Time,
) error {
	var eventOld, eventNew *domain.TicketStatus
	if old != current {
		eventOld, eventNew = &old, &current
	}
	if err := s.store.AppendActivity(ctx, domain.PublicActivityEvent{ID: activityID, TicketID: id, Type: event,
		ActorID: &actor.ID, ActorRole: string(identity.Staff), DepartmentID: actor.DepartmentID, OldStatus: eventOld, NewStatus: eventNew, Summary: summary, CreatedAt: now}); err != nil {
		return err
	}
	if len(ids) > 0 {
		images, err := s.media.BindToActivity(ctx, actor.ID, activityID, ids)
		if err != nil {
			return err
		}
		if err := s.store.SaveEvidence(ctx, activityID, images); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) recordOperationResolution(ctx context.Context, id string, current, resolved domain.TicketStatus, now time.Time) error {
	resolvedID := uuid.NewString()
	if err := s.store.AppendActivity(ctx, domain.PublicActivityEvent{ID: resolvedID, TicketID: id, Type: domain.AutoResolved,
		ActorRole: "SYSTEM", OldStatus: &current, NewStatus: &resolved, Summary: domain.DefaultResolutionSummary, CreatedAt: now}); err != nil {
		return err
	}
	if err := s.record(ctx, id, "AUTO_RESOLVED", identity.User{}, current, resolved, resolvedID, nil, true, nil); err != nil {
		return err
	}
	return nil
}

func (s *Service) loadOperationResult(ctx context.Context, actor identity.User, number, activityID string, result *OperationResult) error {
	var err error
	result.Ticket, err = s.DepartmentDetail(ctx, actor, number)
	for _, activity := range result.Ticket.PublicActivities {
		if activity.ID == activityID {
			result.Activity = activity
			break
		}
	}
	return err
}

func (s *Service) record(ctx context.Context, id, action string, actor identity.User, old, current domain.TicketStatus, activityID string, evidenceIDs []string, autoResolved bool, extraDetails map[string]any) error {
	entry := audit.Entry{EntityType: "TICKET", EntityID: id, Action: action, ActorType: "SYSTEM",
		Details: map[string]any{"oldStatus": old, "newStatus": current, "activityId": activityID,
			"evidenceImageIds": append([]string{}, evidenceIDs...), "autoResolved": autoResolved}}
	for key, value := range extraDetails {
		entry.Details[key] = value
	}
	if actor.ID != "" {
		entry.ActorType = "USER"
		entry.ActorUserID = &actor.ID
		entry.DepartmentID = actor.DepartmentID
		for _, role := range actor.Roles {
			entry.ActorRoles = append(entry.ActorRoles, string(role))
		}
	}
	return s.audit.Record(ctx, entry)
}

func (s *Service) dispatch(ctx context.Context, event notifications.Event) {
	id := event.TicketID
	s.pending.Add(1)
	go func() {
		defer s.pending.Done()
		hookCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
		defer cancel()
		select {
		case s.slots <- struct{}{}:
			defer func() { <-s.slots }()
		case <-hookCtx.Done():
			slog.Warn("ticket post-commit hook skipped due to concurrency limit timeout", "ticketId", id)
			return
		}
		defer func() {
			if value := recover(); value != nil {
				slog.Error("ticket post-commit hook panicked", "ticketId", id, "panic", value)
			}
		}()
		s.notify.OnMajorEvent(hookCtx, event)
	}()
}

func (s *Service) Wait(ctx context.Context) error {
	done := make(chan struct{})
	go func() { s.pending.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
