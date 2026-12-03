package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const threadImages = "thread_message_images"

type ThreadRepository struct{ *database.Connection }

type threadImageRow struct {
	ID, TicketID, UploadedBy, StorageKey, FileName string
	ThreadMessageID                                *string
	MIMEType                                       string `gorm:"column:mime_type"`
	SizeBytes, SortOrder                           int
	ExpiresAt                                      *time.Time
	CreatedAt                                      time.Time
}

func (row threadImageRow) image() application.ThreadImage {
	return application.ThreadImage{TicketID: row.TicketID, ThreadMessageID: row.ThreadMessageID,
		ReportImage: domain.ReportImage{ID: row.ID, UploadedBy: row.UploadedBy, StorageKey: row.StorageKey,
			FileName: row.FileName, MIMEType: row.MIMEType, SizeBytes: row.SizeBytes, SortOrder: row.SortOrder,
			EXIFStripped: true, ExpiresAt: row.ExpiresAt, CreatedAt: row.CreatedAt}}
}

func (r ThreadRepository) InsertThreadImage(ctx context.Context, img application.ThreadImage) error {
	row := threadImageRow{ID: img.ID, TicketID: img.TicketID, UploadedBy: img.UploadedBy,
		StorageKey: img.StorageKey, FileName: img.FileName, MIMEType: img.MIMEType, SizeBytes: img.SizeBytes,
		ExpiresAt: img.ExpiresAt, CreatedAt: img.CreatedAt}
	return r.DB(ctx).Table(threadImages).Create(&row).Error
}

func (r ThreadRepository) SetThreadImageExpiry(ctx context.Context, id string, expires time.Time) error {
	return r.DB(ctx).Table(threadImages).Where("id = ?", id).Update("expires_at", expires).Error
}

func (r ThreadRepository) ThreadImageByID(ctx context.Context, id string) (application.ThreadImage, error) {
	var row threadImageRow
	err := r.DB(ctx).Table(threadImages).Where("id = ?", id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = domain.ErrNotFound
	}
	return row.image(), err
}

func queryThreadImages(query *gorm.DB) ([]application.ThreadImage, error) {
	rows := []threadImageRow{}
	if err := query.Find(&rows).Error; err != nil {
		return nil, err
	}
	result := make([]application.ThreadImage, 0, len(rows))
	for _, row := range rows {
		result = append(result, row.image())
	}
	return result, nil
}

func (r ThreadRepository) ThreadImagesForBinding(ctx context.Context, ticketID string, ids []string) ([]application.ThreadImage, error) {
	return queryThreadImages(r.DB(ctx).Table(threadImages).Where("ticket_id = ? AND id IN ?", ticketID, ids).
		Order("id").Clauses(clause.Locking{Strength: "UPDATE"}))
}

func (r ThreadRepository) BindThreadImage(ctx context.Context, id, messageID string, order int) error {
	return r.DB(ctx).Table(threadImages).Where("id = ?", id).Updates(map[string]any{
		"thread_message_id": messageID, "sort_order": order, "expires_at": nil,
	}).Error
}

func (r ThreadRepository) ThreadImagesByMessageIDs(ctx context.Context, ids []string) ([]application.ThreadImage, error) {
	return queryThreadImages(r.DB(ctx).Table(threadImages).Where("thread_message_id IN ?", ids).
		Order("thread_message_id,sort_order,id"))
}

func (r ThreadRepository) ExpiredThreadImageIDs(ctx context.Context, cutoff time.Time, after string, limit int) ([]string, error) {
	ids := []string{}
	err := r.DB(ctx).Raw(`
 SELECT i.id FROM thread_message_images i JOIN tickets t ON i.ticket_id=t.id
 WHERE t.status <> 'RESOLVED' AND i.thread_message_id IS NULL AND i.expires_at <= ?
 AND (i.expires_at <> i.created_at OR i.created_at <= ?) AND i.id > ?
 ORDER BY i.id LIMIT ?`, cutoff, cutoff.Add(-domain.ThreadUploadReservationGrace), after, limit).Scan(&ids).Error
	return ids, err
}

func (r ThreadRepository) LockExpiredThreadImage(ctx context.Context, id string, cutoff time.Time) (application.ThreadImage, error) {
	var ticketID string
	locked := r.DB(ctx).Raw(`
 SELECT t.id FROM tickets t JOIN thread_message_images i ON i.ticket_id=t.id
 WHERE i.id=? AND t.status <> 'RESOLVED' FOR UPDATE OF t SKIP LOCKED`, id).Scan(&ticketID)
	if locked.Error != nil {
		return application.ThreadImage{}, locked.Error
	}
	if locked.RowsAffected == 0 {
		return application.ThreadImage{}, domain.ErrNotFound
	}
	var row threadImageRow
	err := r.DB(ctx).Table(threadImages).
		Where("id = ? AND thread_message_id IS NULL AND expires_at <= ?", id, cutoff).
		Where("expires_at <> created_at OR created_at <= ?", cutoff.Add(-domain.ThreadUploadReservationGrace)).
		Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = domain.ErrNotFound
	}
	return row.image(), err
}

func (r ThreadRepository) DeleteThreadImage(ctx context.Context, id string) error {
	return r.DB(ctx).Exec("DELETE FROM thread_message_images WHERE id = ?", id).Error
}
