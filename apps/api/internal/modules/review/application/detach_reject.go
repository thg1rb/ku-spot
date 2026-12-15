package application

import (
	"context"
	"strings"
	"time"
	"unicode/utf8"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type DetachRejectInput struct {
	Reason            string `json:"reason"`
	ConfirmVoidTicket bool   `json:"confirmVoidTicket"`
}

type DetachRejectResult struct {
	TicketID     string        `json:"ticketId"`
	TicketNumber string        `json:"ticketNumber"`
	ReportID     string        `json:"reportId"`
	ReportNumber string        `json:"reportNumber"`
	ReportStatus report.Status `json:"reportStatus"`
	TicketVoided bool          `json:"ticketVoided"`
}

type VoidTicketStore interface {
	VoidEmptyTicket(ctx context.Context, ticketID string) ([]string, error)
	InvalidateReportNotifications(ctx context.Context, reportID string) error
}

func (s *Service) SetVoidTicketStore(store VoidTicketStore) {
	s.voidStore = store
}

func rejectionReason(raw string) (string, error) {
	reason := strings.TrimSpace(raw)
	if reason == "" {
		return "", domain.ErrReasonRequired
	}
	if strings.ContainsRune(reason, 0) || utf8.RuneCountInString(reason) > 1000 {
		return "", domain.ErrInvalid
	}
	return reason, nil
}

func (s *Service) DetachAndReject(
	ctx context.Context, actor identity.User, ticketID, reportID string, in DetachRejectInput,
) (DetachRejectResult, error) {
	if err := authorize(actor); err != nil {
		return DetachRejectResult{}, err
	}
	if s.reassignment == nil || s.voidStore == nil {
		return DetachRejectResult{}, apperror.Unavailable
	}

	var result DetachRejectResult
	var run TicketAIReevaluation
	var objectKeys []string
	event := MajorEvent{Type: notifications.ReportRejected, ReportID: reportID}
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.rejectLockedAttachment(tx, actor, ticketID, reportID, in, event, &result, &run, &objectKeys)
	})
	if err != nil {
		return DetachRejectResult{}, err
	}

	s.publishThreadChanges(ticketID)
	if result.TicketVoided {
		if len(objectKeys) > 0 && s.objectDeleter != nil {
			s.objectDeleter.DeleteObjects(ctx, objectKeys)
		}
	} else {
		s.dispatchReassignmentRun(ctx, run)
		s.dispatchTicketEmbed(ctx, ticketID, reportID)
	}
	s.dispatchNotification(ctx, event)
	return result, nil
}

func (s *Service) lockDetachableReport(ctx context.Context, ticketID, reportID, actorID string) (ticket.Ticket, report.Report, error) {
	t, err := s.tickets.Lock(ctx, ticketID)
	if err != nil {
		return ticket.Ticket{}, report.Report{}, err
	}
	if err := s.checkTicketSoD(ctx, ticketID, actorID); err != nil {
		return ticket.Ticket{}, report.Report{}, err
	}
	if err := t.RequireActive(); err != nil {
		return ticket.Ticket{}, report.Report{}, err
	}
	// The Ticket lock protects confirmed membership and avoids locking Reports on other Tickets.
	r, err := s.reports.Find(ctx, reportID, false)
	if err != nil {
		return ticket.Ticket{}, report.Report{}, err
	}
	if r.Status != report.Confirmed || r.TicketID == nil || *r.TicketID != ticketID || r.ReportNumber == nil {
		return ticket.Ticket{}, report.Report{}, report.ErrNotFound
	}
	if err := domain.CheckReportSoD(actorID, r.ReporterID); err != nil {
		return ticket.Ticket{}, report.Report{}, err
	}

	return t, r, nil
}

func (s *Service) detachReviewedReport(ctx context.Context, actorID string, t ticket.Ticket, ticketID, reportID string, void bool, now time.Time) (TicketAIReevaluation, []string, error) {
	if void {
		keys, err := s.voidStore.VoidEmptyTicket(ctx, ticketID)
		return TicketAIReevaluation{}, keys, err
	}
	if err := s.voidStore.InvalidateReportNotifications(ctx, reportID); err != nil {
		return TicketAIReevaluation{}, nil, err
	}
	run, err := s.recordDetachment(ctx, actorID, t, reportID, now)
	return run, nil, err
}

func (s *Service) recordDetachment(
	ctx context.Context, actorID string, t ticket.Ticket, reportID string, now time.Time,
) (TicketAIReevaluation, error) {
	event := ticket.PublicActivityEvent{
		TicketID: t.ID, ActorID: &actorID, ActorRole: "REVIEWER", Type: ticket.ReportDetached,
		Summary: "ผู้ตรวจสอบนำรายงานที่เชื่อมโยงออก 1 รายการ", CreatedAt: now,
	}
	if err := s.tickets.AppendActivity(ctx, event); err != nil {
		return TicketAIReevaluation{}, err
	}
	return s.reassignmentReevaluation(ctx, t, reportID, now)
}

func (s *Service) auditDetachReject(
	ctx context.Context, actor identity.User, t ticket.Ticket, reportID, reason string, void bool,
) error {
	action := "DETACH_AND_REJECT_REPORT"
	ticketDetails := map[string]any{"ticketId": t.ID, "reportId": reportID, "reason": reason}
	reportDetails := map[string]any{"ticketId": t.ID, "reportId": reportID, "reason": reason}
	if void {
		action = "VOID_TICKET_AND_REJECT_REPORT"
		ticketDetails["ticketDeleted"] = true
		ticketDetails["ticketNumber"] = t.TicketNumber
		ticketDetails["previousStatus"] = t.Status
		reportDetails["ticketNumber"] = t.TicketNumber
		reportDetails["ticketVoided"] = true
	}
	if err := s.record(ctx, actor, "TICKET", t.ID, action, ticketDetails); err != nil {
		return err
	}
	return s.record(ctx, actor, "REPORT", reportID, action, reportDetails)
}

func (s *Service) rejectLockedAttachment(
	tx context.Context, actor identity.User, ticketID, reportID string, in DetachRejectInput,
	event MajorEvent, result *DetachRejectResult, run *TicketAIReevaluation, objectKeys *[]string,
) error {

	t, r, err := s.lockDetachableReport(tx, ticketID, reportID, actor.ID)
	if err != nil {
		return err
	}
	reason, err := rejectionReason(in.Reason)
	if err != nil {
		return err
	}
	count, err := s.reassignment.ConfirmedReportCount(tx, ticketID)
	if err != nil {
		return err
	}
	void := count == 1
	if void && !in.ConfirmVoidTicket {
		return domain.ErrConfirmVoidRequired
	}

	now := s.now().UTC()
	r.Status, r.TicketID, r.RejectionReason = report.Rejected, nil, &reason
	r.ReviewedBy, r.ReviewedAt, r.UpdatedAt = &actor.ID, &now, now
	if err := s.reports.SaveReview(tx, r); err != nil {
		return err
	}

	*run, *objectKeys, err = s.detachReviewedReport(tx, actor.ID, t, ticketID, reportID, void, now)
	if err != nil {
		return err
	}
	if err := s.auditDetachReject(tx, actor, t, reportID, reason, void); err != nil {
		return err
	}
	*result = DetachRejectResult{
		TicketID: ticketID, TicketNumber: t.TicketNumber,
		ReportID: reportID, ReportNumber: *r.ReportNumber,
		ReportStatus: r.Status, TicketVoided: void,
	}
	return s.enqueueNotification(tx, event)
}
