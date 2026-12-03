package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type Repository struct{ DB *database.Connection }

const ineligibleRecipient = "email recipient no longer eligible"

func (r Repository) DeliverNext(ctx context.Context, send func(context.Context, domain.Delivery) error) (bool, error) {
	var row domain.Delivery
	var found bool
	if err := r.DB.WithTx(ctx, func(tx context.Context) error {
		result := r.DB.DB(tx).Raw(`
   UPDATE email_notification_logs
   SET last_attempt_at = clock_timestamp()
   WHERE id = (
    SELECT id FROM email_notification_logs
    WHERE (status = 'PENDING' AND (last_attempt_at IS NULL OR last_attempt_at <= clock_timestamp() - interval '1 minute'))
       OR (status = 'FAILED' AND retry_count < 3 AND last_error IS DISTINCT FROM ? AND
           last_attempt_at <= clock_timestamp() - CASE WHEN retry_count = 1 THEN interval '1 minute' ELSE interval '5 minutes' END)
    ORDER BY created_at, id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
   )
   RETURNING id, recipient_email, subject, body_preview, event_type, payload`, ineligibleRecipient).Scan(&row)
		if result.Error != nil || result.RowsAffected == 0 {
			return result.Error
		}
		found = true
		return nil
	}); err != nil || !found {
		return found, err
	}

	switch row.EventType {
	case domain.WaitingInformation, domain.DepartmentAction, domain.Resolved, domain.EventReportReassigned:
		var eligible bool
		err := r.DB.DB(ctx).Raw(`
 SELECT EXISTS (
   SELECT 1 FROM email_notification_logs n JOIN users u ON u.id = n.recipient_user_id
   WHERE n.id = ? AND u.is_active AND u.email = n.recipient_email
     AND EXISTS (
       SELECT 1 FROM reports p WHERE p.ticket_id = n.ticket_id AND p.reporter_id = u.id AND p.status = 'CONFIRMED'
         AND (n.event_type <> 'REPORT_REASSIGNED' OR p.id = n.report_id)
     )
 )`, row.ID).Scan(&eligible).Error
		if err != nil {
			return true, err
		}
		if !eligible {
			return true, r.DB.DB(ctx).Exec(`
 UPDATE email_notification_logs SET status = 'FAILED', last_error = ? WHERE id = ?`,
				ineligibleRecipient, row.ID).Error
		}
	}
	sendErr := send(ctx, row)
	if sendErr != nil && errors.Is(ctx.Err(), context.Canceled) {
		return true, ctx.Err()
	}

	writeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	if sendErr != nil {
		return true, r.DB.DB(writeCtx).Exec(`
   UPDATE email_notification_logs
   SET status = 'FAILED', last_attempt_at = clock_timestamp(),
       retry_count = retry_count + 1, last_error = ?
   WHERE id = ?`, sendErr.Error(), row.ID).Error
	}
	return true, r.DB.DB(writeCtx).Exec(`
  UPDATE email_notification_logs
  SET status = 'SENT', last_attempt_at = clock_timestamp(),
      sent_at = clock_timestamp(), last_error = NULL
  WHERE id = ?`, row.ID).Error
}
