package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const activityTable = "activity_evidence_images"

type ActivityImageFields = imageRow

type activityImageRow struct {
	ActivityImageFields `gorm:"embedded"`
	ActivityEventID     *string
}

func (r *Repository) InsertActivity(ctx context.Context, img domain.ReportImage) error {
	return r.db.DB(ctx).Table(activityTable).Omit("ReportID").Create(&activityImageRow{ActivityImageFields: imageRow(img)}).Error
}

func (r *Repository) ActivityByID(ctx context.Context, id string) (application.ActivityImage, error) {
	var row activityImageRow
	err := r.db.DB(ctx).Table(activityTable).Where("id = ?", id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = domain.ErrNotFound
	}
	return application.ActivityImage{ReportImage: domain.ReportImage(row.ActivityImageFields), ActivityEventID: row.ActivityEventID}, err
}

func (r *Repository) LockActivityImages(ctx context.Context, ids []string) ([]application.ActivityImage, error) {
	rows := []activityImageRow{}
	err := r.db.DB(ctx).Table(activityTable).Where("id IN ?", ids).
		Order("id").Clauses(clause.Locking{Strength: "UPDATE"}).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	result := make([]application.ActivityImage, 0, len(rows))
	for _, row := range rows {
		result = append(result, application.ActivityImage{ReportImage: domain.ReportImage(row.ActivityImageFields), ActivityEventID: row.ActivityEventID})
	}
	return result, nil
}

func (r *Repository) BindActivity(ctx context.Context, eventID, imageID string, order int) error {
	return r.db.DB(ctx).Table(activityTable).Where("id = ?", imageID).Updates(map[string]any{
		"activity_event_id": eventID, "sort_order": order, "expires_at": nil,
	}).Error
}

func (r *Repository) DeleteExpiredActivity(ctx context.Context, cutoff time.Time, limit int) ([]string, error) {
	keys := []string{}
	err := r.db.DB(ctx).Raw(`
		WITH expired AS (
			SELECT id FROM activity_evidence_images
			WHERE activity_event_id IS NULL AND expires_at <= ?
			ORDER BY expires_at, id LIMIT ? FOR UPDATE SKIP LOCKED
		)
		DELETE FROM activity_evidence_images AS image USING expired
		WHERE image.id = expired.id
		RETURNING image.storage_key`, cutoff, limit).Scan(&keys).Error
	return keys, err
}
