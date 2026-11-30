package postgres

import (
	"context"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type Repository struct{ DB *database.Connection }

func (r Repository) Enqueue(ctx context.Context, event domain.Event, base string) error {
	return r.DB.DB(ctx).Exec(`
 INSERT INTO email_notification_logs (event_type,ticket_id,report_id,recipient_user_id,recipient_email,subject,body_preview)
 SELECT DISTINCT ?,t.id,CAST(NULLIF(?, '') AS uuid),u.id,u.email,?,? || '/tickets/' || t.ticket_number
 FROM tickets t JOIN reports p ON p.ticket_id=t.id JOIN users u ON u.id=p.reporter_id
 WHERE t.id=? AND p.status='CONFIRMED' AND (NULLIF(?, '') IS NULL OR p.id=CAST(NULLIF(?, '') AS uuid))`,
		event.Type, event.ReportID, event.Subject(), base, event.TicketID, event.ReportID, event.ReportID).Error
}

func (r Repository) DeliverNext(ctx context.Context, send func(context.Context, email.Message) error) (bool, error) {
	var found bool
	err := r.DB.WithTx(ctx, func(tx context.Context) error {
		var row struct{ ID, RecipientEmail, Subject, BodyPreview string }
		result := r.DB.DB(tx).Raw(`
   SELECT id,recipient_email,subject,body_preview FROM email_notification_logs
   WHERE status='PENDING' OR (status='FAILED' AND retry_count<3 AND
    last_attempt_at <= now() - CASE WHEN retry_count=1 THEN interval '1 minute' ELSE interval '5 minutes' END)
   ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&row)
		if result.Error != nil || result.RowsAffected == 0 {
			return result.Error
		}
		found = true
		if err := send(tx, email.Message{ID: row.ID, To: row.RecipientEmail, Subject: row.Subject, Body: row.BodyPreview}); err != nil {
			return r.DB.DB(tx).Exec(`UPDATE email_notification_logs SET status='FAILED',last_attempt_at=clock_timestamp(),
    retry_count=retry_count+1,last_error=? WHERE id=?`, err.Error(), row.ID).Error
		}
		return r.DB.DB(tx).Exec(`UPDATE email_notification_logs SET status='SENT',last_attempt_at=clock_timestamp(),
   sent_at=clock_timestamp(),last_error=NULL WHERE id=?`, row.ID).Error
	})
	return found, err
}
