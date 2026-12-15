package postgres

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"time"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Repository struct{ db *database.Connection }

func New(db *database.Connection) *Repository { return &Repository{db: db} }

type ticketRow struct {
	CampusID                                                  string
	SeveritySnapshot                                          `gorm:"embedded"`
	ID, TicketNumber, Title, Summary, CategoryID, ConfirmedBy string
	Status                                                    domain.TicketStatus
	Severity                                                  domain.Severity
	LocationID, LocationName, LocationDetailNote              *string
	Lat, Lng                                                  *float64
	ConfirmedAt, CreatedAt, UpdatedAt                         time.Time
	ReevaluationRevision                                      int
	ResolvedAt                                                *time.Time
	ResolutionSummary                                         *string
}

func utcTime(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	utc := value.UTC()
	return &utc
}

func (r *Repository) Lock(ctx context.Context, id string) (domain.Ticket, error) {
	var row ticketRow
	err := r.db.DB(ctx).Table("tickets").Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.Ticket{}, domain.ErrNotFound
	}
	if err != nil {
		return domain.Ticket{}, err
	}
	return domain.Ticket{
		ID: row.ID, CampusID: row.CampusID, TicketNumber: row.TicketNumber, Title: row.Title, Summary: row.Summary,
		Status: row.Status, CategoryID: row.CategoryID, Severity: row.Severity, SeverityAssessment: row.Assessment(row.Severity),
		Location:    report.Location{ID: row.LocationID, Name: row.LocationName, DetailNote: row.LocationDetailNote, Lat: row.Lat, Lng: row.Lng},
		ConfirmedBy: row.ConfirmedBy, ConfirmedAt: row.ConfirmedAt.UTC(), ReevaluationRevision: row.ReevaluationRevision,
		ResolvedAt: utcTime(row.ResolvedAt), ResolutionSummary: row.ResolutionSummary, CreatedAt: row.CreatedAt.UTC(), UpdatedAt: row.UpdatedAt.UTC(),
	}, nil
}

func (r *Repository) LockStatusForShare(ctx context.Context, id string) (domain.TicketStatus, error) {
	var row struct{ Status domain.TicketStatus }
	err := r.db.DB(ctx).Table("tickets").Select("status").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("id = ?", id).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", domain.ErrNotFound
	}
	return row.Status, err
}

func (r *Repository) Insert(ctx context.Context, t domain.Ticket) error {
	values := map[string]any{
		"id": t.ID, "ticket_number": t.TicketNumber, "title": t.Title, "summary": t.Summary,
		"status": t.Status, "category_id": t.CategoryID, "severity": t.Severity,
		"location_id": t.Location.ID, "location_name": t.Location.Name, "location_detail_note": t.Location.DetailNote,
		"lat": t.Location.Lat, "lng": t.Location.Lng, "confirmed_by": t.ConfirmedBy,
		"confirmed_at": t.ConfirmedAt, "created_at": t.CreatedAt, "updated_at": t.UpdatedAt,
	}
	if t.CampusID != "" {
		values["campus_id"] = t.CampusID
	}
	if err := addSeveritySnapshot(values, t.SeverityAssessment); err != nil {
		return err
	}
	return r.db.DB(ctx).Table("tickets").Create(values).Error
}

func (r *Repository) SaveState(ctx context.Context, t domain.Ticket) error {
	values := map[string]any{
		"title": t.Title, "summary": t.Summary, "category_id": t.CategoryID, "severity": t.Severity,
		"status": t.Status, "resolved_at": t.ResolvedAt, "resolution_summary": t.ResolutionSummary,
		"updated_at": t.UpdatedAt, "reevaluation_revision": t.ReevaluationRevision,
	}
	if err := addSeveritySnapshot(values, t.SeverityAssessment); err != nil {
		return err
	}
	return r.db.DB(ctx).Table("tickets").Where("id = ?", t.ID).Updates(values).Error
}

type assignmentRow struct {
	TicketID, DepartmentID, Name, AssignedBy string
	AssignedAt                               time.Time
	IsCompleted                              bool
	CompletedBy, CompletionNote              *string
	CompletedAt                              *time.Time
}

func (r *Repository) Assignments(ctx context.Context, id string) ([]domain.DepartmentAssignment, error) {
	var rows []assignmentRow
	err := r.db.DB(ctx).Table("ticket_department_assignments AS a").Select("a.*, d.name").
		Joins("JOIN departments d ON d.id = a.department_id").Where("a.ticket_id = ?", id).
		Order("LOWER(d.name), a.department_id").Scan(&rows).Error
	items := make([]domain.DepartmentAssignment, 0, len(rows))
	for _, row := range rows {
		items = append(items, domain.DepartmentAssignment{
			TicketID: row.TicketID, DepartmentID: row.DepartmentID, Name: row.Name, AssignedBy: row.AssignedBy,
			AssignedAt: row.AssignedAt.UTC(), IsCompleted: row.IsCompleted, CompletedBy: row.CompletedBy,
			CompletedAt: utcTime(row.CompletedAt), CompletionNote: row.CompletionNote,
		})
	}
	return items, err
}

func (r *Repository) AddAssignment(ctx context.Context, a domain.DepartmentAssignment) error {
	err := r.db.DB(ctx).Table("ticket_department_assignments").Create(map[string]any{
		"ticket_id": a.TicketID, "department_id": a.DepartmentID, "assigned_by": a.AssignedBy, "assigned_at": a.AssignedAt,
	}).Error
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.ConstraintName == "ticket_department_campus_check" {
		return apperror.New(422, "CAMPUS_MISMATCH", "The department must belong to the ticket’s campus.")
	}
	return err
}

func (r *Repository) RemoveAssignments(ctx context.Context, id string, ids []string) error {
	return r.db.DB(ctx).Exec("DELETE FROM ticket_department_assignments WHERE ticket_id = ? AND department_id IN ?", id, ids).Error
}

func (r *Repository) AppendActivity(ctx context.Context, e domain.PublicActivityEvent) error {
	values := map[string]any{
		"ticket_id": e.TicketID, "type": e.Type, "actor_id": e.ActorID, "actor_role": e.ActorRole,
		"department_id": e.DepartmentID, "old_status": e.OldStatus, "new_status": e.NewStatus,
		"summary": e.Summary, "created_at": e.CreatedAt,
	}
	if e.ID != "" {
		values["id"] = e.ID
	}
	return r.db.DB(ctx).Table("public_activity_events").Create(values).Error
}
