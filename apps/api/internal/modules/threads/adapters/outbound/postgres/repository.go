package postgres

import (
	"context"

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

const projection = `SELECT m.*,u.username AS author_username,d.name AS author_department_name
 FROM thread_messages m JOIN users u ON u.id=m.author_id LEFT JOIN departments d ON d.id=m.author_department_id`

func (r Repository) List(ctx context.Context, id string) ([]domain.Message, error) {
	rows := make([]domain.Message, 0)
	err := r.DB(ctx).Raw(projection+" WHERE m.ticket_id=? ORDER BY m.created_at,m.id", id).Scan(&rows).Error
	return rows, err
}

func (r Repository) Insert(ctx context.Context, m domain.Message) (domain.Message, error) {
	err := r.DB(ctx).Exec(`INSERT INTO thread_messages (id,ticket_id,author_id,author_role,author_department_id,body,created_at)
 VALUES (?,?,?,?,?,?,?)`, m.ID, m.TicketID, m.AuthorID, m.AuthorRole, m.AuthorDepartmentID, m.Body, m.CreatedAt).Error
	if err != nil {
		return m, err
	}
	err = r.DB(ctx).Raw(projection+" WHERE m.id=?", m.ID).Scan(&m).Error
	return m, err
}
