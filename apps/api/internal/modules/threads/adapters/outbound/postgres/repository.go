package postgres

import (
	"context"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type Repository struct {
	*tickets.Repository
	*database.Connection
}

func (r Repository) Status(ctx context.Context, id string) (ticket.TicketStatus, error) {
	var row struct{ Status ticket.TicketStatus }
	result := r.DB(ctx).Raw("SELECT status FROM tickets WHERE id=?", id).Scan(&row)
	if result.Error == nil && result.RowsAffected == 0 {
		return "", ticket.ErrNotFound
	}
	return row.Status, result.Error
}

func (r Repository) Assigned(ctx context.Context, id string, department *string) (bool, error) {
	if department == nil {
		return false, nil
	}
	var assigned bool
	err := r.DB(ctx).Raw("SELECT EXISTS(SELECT 1 FROM ticket_department_assignments WHERE ticket_id=? AND department_id=?)", id, *department).Scan(&assigned).Error
	return assigned, err
}

const projection = `SELECT m.*,CASE WHEN m.message_type = 'USER_MESSAGE' THEN u.username ELSE '' END AS author_username,d.name AS author_department_name
 FROM thread_messages m JOIN users u ON u.id=m.author_id LEFT JOIN departments d ON d.id=m.author_department_id`

type messageRow struct {
	ID, TicketID, AuthorID, AuthorUsername, Body string
	AuthorRole                                   identity.Role
	AuthorDepartmentID, AuthorDepartmentName     *string
	MessageType                                  domain.MessageType
	CreatedAt                                    time.Time
}

func (row messageRow) message() domain.Message {
	return domain.Message{ID: row.ID, TicketID: row.TicketID, AuthorID: row.AuthorID,
		AuthorUsername: row.AuthorUsername, AuthorRole: row.AuthorRole, AuthorDepartmentID: row.AuthorDepartmentID,
		AuthorDepartmentName: row.AuthorDepartmentName, Body: row.Body, MessageType: row.MessageType, CreatedAt: row.CreatedAt}
}

func (r Repository) List(ctx context.Context, id string) ([]domain.Message, error) {
	return r.list(ctx, " WHERE m.ticket_id=?", id)
}

func (r Repository) ListAfter(ctx context.Context, id, afterID string) ([]domain.Message, error) {
	var cursor struct{ CreatedAt time.Time }
	result := r.DB(ctx).Raw("SELECT created_at FROM thread_messages WHERE ticket_id=? AND id=?", id, afterID).Scan(&cursor)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, application.ErrUnknownCursor
	}
	return r.list(ctx, " WHERE m.ticket_id=? AND (m.created_at,m.id)>(?,?)", id, cursor.CreatedAt, afterID)
}

func (r Repository) list(ctx context.Context, where string, args ...any) ([]domain.Message, error) {
	rows := []messageRow{}
	if err := r.DB(ctx).Raw(projection+where+" ORDER BY m.created_at,m.id", args...).Scan(&rows).Error; err != nil {
		return nil, err
	}
	messages := make([]domain.Message, 0, len(rows))
	for _, row := range rows {
		messages = append(messages, row.message())
	}
	return messages, nil
}

func (r Repository) Insert(ctx context.Context, m domain.Message) (domain.Message, error) {
	err := r.DB(ctx).Exec(`INSERT INTO thread_messages (id,ticket_id,author_id,author_role,author_department_id,body,message_type,created_at)
 VALUES (?,?,?,?,?,?,?,GREATEST(?::timestamptz, (
 SELECT created_at + interval '1 microsecond' FROM thread_messages WHERE ticket_id=? ORDER BY created_at DESC,id DESC LIMIT 1
 )))`, m.ID, m.TicketID, m.AuthorID, m.AuthorRole, m.AuthorDepartmentID, m.Body, m.MessageType, m.CreatedAt, m.TicketID).Error
	if err != nil {
		return m, err
	}
	var row messageRow
	err = r.DB(ctx).Raw(projection+" WHERE m.id=?", m.ID).Scan(&row).Error
	return row.message(), err
}
