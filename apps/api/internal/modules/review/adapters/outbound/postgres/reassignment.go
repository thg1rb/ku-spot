package postgres

import (
	"context"
	"errors"
	"strings"
	"time"

	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"gorm.io/gorm"
)

func (r *Repository) Snapshot(ctx context.Context, read func(context.Context) error) error {
	return r.db.Snapshot(ctx, read)
}

func (r *Repository) TicketStatus(ctx context.Context, id string) (ticket.TicketStatus, error) {
	var row struct{ Status ticket.TicketStatus }
	err := r.db.DB(ctx).Table("tickets").Select("status").Where("id = ?", id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", ticket.ErrNotFound
	}
	return row.Status, err
}

func (r *Repository) ConfirmedReportCount(ctx context.Context, id string) (int, error) {
	var count int64
	err := r.db.DB(ctx).Table("reports").Where("ticket_id = ? AND status = 'CONFIRMED'", id).Count(&count).Error
	return int(count), err
}

func (r *Repository) SelfReportedTicketIDs(ctx context.Context, actorID string, ticketIDs []string) ([]string, error) {
	if len(ticketIDs) == 0 {
		return nil, nil
	}
	var ids []string
	err := r.db.DB(ctx).Table("reports").
		Where("reporter_id = ? AND status = 'CONFIRMED' AND ticket_id IN ?", actorID, ticketIDs).
		Distinct().Pluck("ticket_id", &ids).Error
	return ids, err
}

func (r *Repository) SelectedConfirmedReports(ctx context.Context, id string, reportIDs []string) ([]domain.Report, error) {
	var rows []struct {
		ID, CampusID, ReporterID, Title, Description string
		ReportNumber, AIGeneratedTitle               *string
		Version                                      int
		PlaceColumns                                 `gorm:"embedded"`
	}
	err := r.db.DB(ctx).Table("reports").
		Select("id, campus_id, reporter_id, title, description, version, report_number, ai_generated_title, location_id, location_name, location_detail_note, lat, lng").
		Where("ticket_id = ? AND status = 'CONFIRMED' AND id = ANY(string_to_array(?, ',')::uuid[])", id, strings.Join(reportIDs, ",")).
		Order("submitted_at, id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	result := make([]domain.Report, 0, len(rows))
	for _, row := range rows {
		result = append(result, domain.Report{
			ID: row.ID, CampusID: row.CampusID, ReporterID: row.ReporterID, Title: row.Title, Description: row.Description,
			ReportNumber: row.ReportNumber, AIGeneratedTitle: row.AIGeneratedTitle, Version: row.Version,
			Location: domain.Location{
				ID: row.LocationID, Name: row.LocationName, DetailNote: row.LocationDetailNote,
				Lat: row.Lat, Lng: row.Lng,
			},
		})
	}
	return result, nil
}

func (r *Repository) ReassignReports(ctx context.Context, from, to string, ids []string, now time.Time) error {
	db := r.db.DB(ctx)
	reportIDs := strings.Join(ids, ",")
	result := db.Exec(`
		UPDATE reports SET ticket_id = ?, updated_at = ?
		WHERE ticket_id = ? AND status = 'CONFIRMED' AND id = ANY(string_to_array(?, ',')::uuid[])
	`, to, now, from, reportIDs)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != int64(len(ids)) {
		return review.ErrInvalid
	}
	return db.Exec(`
		UPDATE email_notification_logs
		SET status = 'FAILED', last_error = ?
		WHERE event_type = ? AND report_id = ANY(string_to_array(?, ',')::uuid[]) AND status <> 'SENT'
	`, notifications.IneligibleRecipient, notifications.EventReportReassigned, reportIDs).Error
}

func (r *Repository) ActiveSynthesisReferences(ctx context.Context, campusID string) ([]app.MergePreviewCategory, []app.ReevaluationDepartment, error) {
	db := r.db.DB(ctx)
	var categories []app.MergePreviewCategory
	err := db.Table("categories").Select("id, name, description").Where("is_active").
		Order("LOWER(name), id").Limit(50).Scan(&categories).Error
	if err != nil {
		return nil, nil, err
	}
	var departments []app.ReevaluationDepartment
	err = db.Table("departments").Select("id, name, responsibility_scope").Where("is_active AND campus_id = NULLIF(?, '')::uuid", campusID).
		Order("LOWER(name), id").Limit(50).Scan(&departments).Error
	return categories, departments, err
}
