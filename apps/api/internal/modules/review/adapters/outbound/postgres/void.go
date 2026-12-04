package postgres

import (
	"context"

	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

func (r *Repository) VoidEmptyTicket(ctx context.Context, ticketID string) ([]string, error) {
	db := r.db.DB(ctx)
	keys := []string{}
	if err := db.Raw(`
		SELECT i.storage_key
		FROM activity_evidence_images i
		JOIN public_activity_events e ON e.id = i.activity_event_id
		WHERE e.ticket_id = ?
		UNION ALL
		SELECT storage_key FROM thread_message_images WHERE ticket_id = ?
	`, ticketID, ticketID).Scan(&keys).Error; err != nil {
		return nil, err
	}
	if err := db.Exec(`
		UPDATE email_notification_logs
		SET ticket_id = NULL,
		    status = CASE WHEN status = 'SENT' THEN status ELSE 'FAILED' END,
		    retry_count = CASE WHEN status = 'SENT' THEN retry_count ELSE GREATEST(retry_count, 3) END,
		    last_error = CASE WHEN status = 'SENT' THEN last_error ELSE ? END
		WHERE ticket_id = ?
	`, notifications.TicketVoided, ticketID).Error; err != nil {
		return nil, err
	}
	if err := db.Exec("DELETE FROM tickets WHERE id = ?", ticketID).Error; err != nil {
		return nil, err
	}
	return keys, nil
}

func (r *Repository) InvalidateReportNotifications(ctx context.Context, reportID string) error {
	return r.db.DB(ctx).Exec(`
		UPDATE email_notification_logs
		SET status = 'FAILED', retry_count = GREATEST(retry_count, 3), last_error = ?
		WHERE report_id = ? AND event_type <> 'REPORT_REJECTED' AND status <> 'SENT'
	`, notifications.IneligibleRecipient, reportID).Error
}
