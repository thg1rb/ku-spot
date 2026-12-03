package postgres

import "context"

func (r Repository) ResolvedWithThread(ctx context.Context, after string, limit int) ([]string, error) {
	ids := []string{}
	err := r.DB(ctx).Raw(`
 SELECT t.id FROM tickets t WHERE t.status = 'RESOLVED' AND t.id > ?
 AND (EXISTS (SELECT 1 FROM thread_messages m WHERE m.ticket_id=t.id)
      OR EXISTS (SELECT 1 FROM thread_message_images i WHERE i.ticket_id=t.id))
 ORDER BY t.id LIMIT ?`, after, limit).Scan(&ids).Error
	return ids, err
}

func (r Repository) ThreadObjectKeys(ctx context.Context, id string) ([]string, error) {
	keys := []string{}
	err := r.DB(ctx).Table("thread_message_images").Where("ticket_id = ?", id).Order("id").Pluck("storage_key", &keys).Error
	return keys, err
}

func (r Repository) DeleteResolvedThread(ctx context.Context, id string) (int64, int64, error) {
	db := r.DB(ctx)
	var ticketID string
	locked := db.Raw("SELECT id FROM tickets WHERE id=? AND status='RESOLVED' FOR UPDATE", id).Scan(&ticketID)
	if locked.Error != nil || locked.RowsAffected == 0 {
		return 0, 0, locked.Error
	}
	images := db.Exec("DELETE FROM thread_message_images WHERE ticket_id=?", id)
	if images.Error != nil {
		return 0, 0, images.Error
	}
	messages := db.Exec("DELETE FROM thread_messages WHERE ticket_id=?", id)
	return messages.RowsAffected, images.RowsAffected, messages.Error
}
