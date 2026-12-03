package postgres

import (
	"context"

	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

func (r *Repository) LoadMergePreview(ctx context.Context, sourceID, targetID string) (app.MergeTicketContext, app.MergeTicketContext, []app.MergePreviewCategory, []app.ReevaluationDepartment, error) {
	db := r.db.DB(ctx)
	var rows []struct {
		ID           string
		TicketNumber string
		Title        string
		Summary      string
		Status       ticket.TicketStatus
		CategoryID   string
		CategoryName string
		Severity     ticket.Severity
		LocationName *string
	}
	if err := db.Table("tickets t").
		Select("t.id, t.ticket_number, t.title, t.summary, t.status, t.category_id, c.name AS category_name, t.severity, t.location_name").
		Joins("JOIN categories c ON c.id = t.category_id").
		Where("t.id IN ?", []string{sourceID, targetID}).
		Scan(&rows).Error; err != nil {
		return app.MergeTicketContext{}, app.MergeTicketContext{}, nil, nil, err
	}
	byID := make(map[string]app.MergeTicketContext, len(rows))
	for _, row := range rows {
		byID[row.ID] = app.MergeTicketContext{
			ID:            row.ID,
			TicketNumber:  row.TicketNumber,
			Title:         row.Title,
			Summary:       row.Summary,
			Status:        row.Status,
			CategoryID:    row.CategoryID,
			CategoryName:  row.CategoryName,
			Severity:      row.Severity,
			LocationName:  row.LocationName,
			DepartmentIDs: []string{},
		}
	}
	source, okSource := byID[sourceID]
	target, okTarget := byID[targetID]
	if !okSource || !okTarget {
		return app.MergeTicketContext{}, app.MergeTicketContext{}, nil, nil, ticket.ErrNotFound
	}

	var deptRows []struct {
		TicketID     string
		DepartmentID string
	}
	if err := db.Table("ticket_department_assignments").
		Select("ticket_id, department_id").
		Where("ticket_id IN ?", []string{sourceID, targetID}).
		Order("department_id").
		Scan(&deptRows).Error; err != nil {
		return app.MergeTicketContext{}, app.MergeTicketContext{}, nil, nil, err
	}
	for _, row := range deptRows {
		switch row.TicketID {
		case sourceID:
			source.DepartmentIDs = append(source.DepartmentIDs, row.DepartmentID)
		case targetID:
			target.DepartmentIDs = append(target.DepartmentIDs, row.DepartmentID)
		}
	}

	var activeCats []app.MergePreviewCategory
	if err := db.Table("categories").
		Select("id, name, description").
		Where("is_active = true").
		Order("LOWER(name), id").
		Limit(50).
		Scan(&activeCats).Error; err != nil {
		return app.MergeTicketContext{}, app.MergeTicketContext{}, nil, nil, err
	}

	var activeDepts []app.ReevaluationDepartment
	if err := db.Table("departments").
		Select("id, name, responsibility_scope").
		Where("is_active = true").
		Order("LOWER(name), id").
		Limit(50).
		Scan(&activeDepts).Error; err != nil {
		return app.MergeTicketContext{}, app.MergeTicketContext{}, nil, nil, err
	}

	return source, target, activeCats, activeDepts, nil
}

func (r *Repository) TransferConfirmedReports(ctx context.Context, sourceID, targetID string) (int64, error) {
	db := r.db.DB(ctx)
	res := db.Exec(`
		UPDATE reports
		SET ticket_id = ?
		WHERE ticket_id = ? AND status = 'CONFIRMED'
	`, targetID, sourceID)
	if res.Error != nil {
		return 0, res.Error
	}
	if err := db.Exec(`
		UPDATE reports
		SET requested_target_ticket_id = ?
		WHERE requested_target_ticket_id = ?
		  AND status IN ('DRAFT', 'PENDING_REVIEW')
	`, targetID, sourceID).Error; err != nil {
		return 0, err
	}
	return res.RowsAffected, nil
}

func (r *Repository) MergeAffectedUsers(ctx context.Context, sourceID, targetID string) (int64, error) {
	db := r.db.DB(ctx)
	inserted := db.Exec(`
		INSERT INTO ticket_affected_users (ticket_id, user_id, created_at)
		SELECT ?, user_id, created_at
		FROM ticket_affected_users
		WHERE ticket_id = ?
		ON CONFLICT (ticket_id, user_id) DO NOTHING
	`, targetID, sourceID)
	if inserted.Error != nil {
		return 0, inserted.Error
	}
	if err := db.Exec(`DELETE FROM ticket_affected_users WHERE ticket_id = ?`, sourceID).Error; err != nil {
		return 0, err
	}
	return inserted.RowsAffected, nil
}

func (r *Repository) OutdateTicketReevaluations(ctx context.Context, ticketIDs ...string) error {
	if len(ticketIDs) == 0 {
		return nil
	}
	return r.db.DB(ctx).Exec(`
		UPDATE ticket_ai_reevaluations
		SET is_outdated = true
		WHERE ticket_id IN ? AND NOT is_reviewed AND NOT is_outdated
	`, ticketIDs).Error
}

func (r *Repository) DeleteSourceTicket(ctx context.Context, sourceID, targetID string) ([]string, error) {
	db := r.db.DB(ctx)
	var keys []string
	if err := db.Table("activity_evidence_images aei").
		Joins("JOIN public_activity_events pae ON pae.id = aei.activity_event_id").
		Where("pae.ticket_id = ?", sourceID).
		Order("aei.created_at, aei.id").
		Pluck("aei.storage_key", &keys).Error; err != nil {
		return nil, err
	}
	// Keep recent upload reservations reachable by retention after deleting
	// the source. These rows stay expired and cannot be activated on the target.
	if err := db.Exec(`
		UPDATE thread_message_images SET ticket_id = ?
		WHERE ticket_id = ? AND thread_message_id IS NULL AND expires_at = created_at
		AND created_at > now() - (? * interval '1 second')
	`, targetID, sourceID, media.ThreadUploadReservationGrace.Seconds()).Error; err != nil {
		return nil, err
	}
	var threadKeys []string
	if err := db.Table("thread_message_images").Where("ticket_id = ?", sourceID).
		Order("id").Pluck("storage_key", &threadKeys).Error; err != nil {
		return nil, err
	}
	keys = append(keys, threadKeys...)
	// Mark unsent outbox rows terminally failed before reparenting so DeliverNext will not send stale links to the deleted source ticket.
	if err := db.Exec(`
		UPDATE email_notification_logs
		SET status = 'FAILED',
		    retry_count = GREATEST(retry_count, 3),
		    last_error = 'source ticket merged and deleted'
		WHERE ticket_id = ? AND status <> 'SENT'
	`, sourceID).Error; err != nil {
		return nil, err
	}
	if err := db.Exec(`
		UPDATE email_notification_logs
		SET ticket_id = ?
		WHERE ticket_id = ?
	`, targetID, sourceID).Error; err != nil {
		return nil, err
	}
	if err := db.Exec(`DELETE FROM tickets WHERE id = ?`, sourceID).Error; err != nil {
		return nil, err
	}
	return keys, nil
}
