package postgres

import (
	"context"
	"encoding/json"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"

	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

func (r *Repository) SaveCompletion(ctx context.Context, a domain.DepartmentAssignment) error {
	return r.db.DB(ctx).Table("ticket_department_assignments").Where("ticket_id=? AND department_id=?", a.TicketID, a.DepartmentID).
		Updates(map[string]any{"is_completed": a.IsCompleted, "completed_by": a.CompletedBy, "completed_at": a.CompletedAt, "completion_note": a.CompletionNote}).Error
}

func (r *Repository) SaveEvidence(ctx context.Context, eventID string, images []media.PublicEvidenceImage) error {
	raw, err := json.Marshal(images)
	if err != nil {
		return err
	}
	return r.db.DB(ctx).Exec("UPDATE public_activity_events SET evidence_images=CAST(? AS jsonb) WHERE id=?", string(raw), eventID).Error
}

func (r *Repository) SetAffected(ctx context.Context, ticketID, userID string, mark bool) (int64, error) {
	db := r.db.DB(ctx)
	var active bool
	if err := db.Raw(`SELECT c.is_active FROM tickets t JOIN campuses c ON c.id = t.campus_id WHERE t.id = ? FOR SHARE OF c`, ticketID).Scan(&active).Error; err != nil {
		return 0, err
	}
	if !active {
		return 0, apperror.New(422, "VALIDATION_ERROR", "The campus is unavailable for new engagement.")
	}
	var err error
	if mark {
		err = db.Exec("INSERT INTO ticket_affected_users (ticket_id,user_id) VALUES (?,?) ON CONFLICT DO NOTHING", ticketID, userID).Error
	} else {
		err = db.Exec("DELETE FROM ticket_affected_users WHERE ticket_id=? AND user_id=?", ticketID, userID).Error
	}
	if err != nil {
		return 0, err
	}
	var count int64
	err = db.Table("ticket_affected_users").Where("ticket_id=?", ticketID).Count(&count).Error
	return count, err
}
