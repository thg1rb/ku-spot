package postgres

import (
	"context"
	"errors"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Repository struct{ db *database.Connection }

func New(db *database.Connection) *Repository { return &Repository{db: db} }

type ticketRow struct {
	ID, TicketNumber     string
	Status               domain.TicketStatus
	ReevaluationRevision int
}

func (r *Repository) Lock(ctx context.Context, id string) (domain.Ticket, error) {
	var row ticketRow
	err := r.db.DB(ctx).Table("tickets").Select("tickets.*").Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.Ticket{}, domain.ErrNotFound
	}
	return domain.Ticket{ID: row.ID, TicketNumber: row.TicketNumber, Status: row.Status,
		ReevaluationRevision: row.ReevaluationRevision}, err

}

func (r *Repository) Insert(ctx context.Context, t domain.Ticket) error {
	return r.db.DB(ctx).Table("tickets").Create(map[string]any{
		"id": t.ID, "ticket_number": t.TicketNumber, "title": t.Title, "summary": t.Summary,
		"status": t.Status, "category_id": t.CategoryID, "severity": t.Severity,
		"location_id": t.Location.ID, "location_name": t.Location.Name, "location_detail_note": t.Location.DetailNote,
		"lat": t.Location.Lat, "lng": t.Location.Lng, "confirmed_by": t.ConfirmedBy,
		"confirmed_at": t.ConfirmedAt, "created_at": t.CreatedAt, "updated_at": t.UpdatedAt,
	}).Error
}

func (r *Repository) SaveState(ctx context.Context, t domain.Ticket) error {
	return r.db.DB(ctx).Table("tickets").Where("id = ?", t.ID).Updates(map[string]any{
		"status": t.Status, "resolved_at": t.ResolvedAt, "updated_at": t.UpdatedAt, "reevaluation_revision": t.ReevaluationRevision,
	}).Error
}

func (r *Repository) Assignments(ctx context.Context, id string) ([]domain.DepartmentAssignment, error) {
	items := []domain.DepartmentAssignment{}
	err := r.db.DB(ctx).Table("ticket_department_assignments AS a").Select("a.*, d.name").
		Joins("JOIN departments d ON d.id = a.department_id").Where("a.ticket_id = ?", id).
		Order("a.department_id").Scan(&items).Error
	return items, err
}

func (r *Repository) AddAssignment(ctx context.Context, a domain.DepartmentAssignment) error {
	return r.db.DB(ctx).Table("ticket_department_assignments").Create(map[string]any{
		"ticket_id": a.TicketID, "department_id": a.DepartmentID, "assigned_by": a.AssignedBy, "assigned_at": a.AssignedAt,
	}).Error
}

func (r *Repository) RemoveAssignments(ctx context.Context, id string, ids []string) error {
	return r.db.DB(ctx).Exec("DELETE FROM ticket_department_assignments WHERE ticket_id = ? AND department_id IN ?", id, ids).Error
}

func (r *Repository) AppendActivity(ctx context.Context, e domain.PublicActivityEvent) error {
	return r.db.DB(ctx).Table("public_activity_events").Create(map[string]any{
		"ticket_id": e.TicketID, "type": e.Type, "actor_id": e.ActorID, "actor_role": e.ActorRole,
		"department_id": e.DepartmentID, "old_status": e.OldStatus, "new_status": e.NewStatus,
		"summary": e.Summary, "created_at": e.CreatedAt,
	}).Error
}
