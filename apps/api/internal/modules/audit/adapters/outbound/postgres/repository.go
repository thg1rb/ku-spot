package postgres

import (
	"context"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type Repository struct{ db *database.Connection }

func New(db *database.Connection) *Repository { return &Repository{db: db} }

type entryRow struct {
	ID                                      string `gorm:"default:gen_random_uuid()"`
	EntityType, EntityID, Action, ActorType string
	ActorUserID, DepartmentID, CampusID     *string
	ActorRoles                              []string       `gorm:"serializer:json;type:jsonb"`
	Details                                 map[string]any `gorm:"serializer:json;type:jsonb"`
	CreatedAt                               time.Time
}

func (r *Repository) Insert(ctx context.Context, e domain.Entry) error {
	if e.CampusID == nil {
		campus, err := r.entityCampus(ctx, e.EntityType, e.EntityID)
		if err != nil {
			return err
		}
		e.CampusID = campus
	}
	row := entryRow{
		EntityType: e.EntityType, EntityID: e.EntityID, Action: e.Action, ActorType: e.ActorType,
		ActorUserID: e.ActorUserID, DepartmentID: e.DepartmentID, CampusID: e.CampusID, ActorRoles: e.ActorRoles,
		Details: e.Details, CreatedAt: e.CreatedAt,
	}
	return r.db.DB(ctx).Table("audit_logs").Create(&row).Error
}

func (r *Repository) entityCampus(ctx context.Context, entity, id string) (*string, error) {
	var query string
	switch entity {
	case "TICKET":
		query = "SELECT campus_id FROM tickets WHERE id = ?"
	case "REPORT":
		query = "SELECT campus_id FROM reports WHERE id = ?"
	case "AI_RUN":
		query = "SELECT r.campus_id FROM ai_analysis_runs a JOIN reports r ON r.id = a.report_id WHERE a.id = ?"
	case "DEPARTMENT":
		query = "SELECT campus_id FROM departments WHERE id = ?"
	case "LOCATION":
		query = "SELECT campus_id FROM campus_locations WHERE id = ?"
	default:
		return nil, nil
	}
	var campus string
	if err := r.db.DB(ctx).Raw(query, id).Scan(&campus).Error; err != nil {
		return nil, err
	}
	if campus == "" {
		return nil, nil
	}
	return &campus, nil
}

func (r *Repository) List(ctx context.Context, f application.Filter, p pagination.Query) ([]domain.Entry, int64, error) {
	query := r.db.DB(ctx).Table("audit_logs")
	if f.EntityType != "" {
		query = query.Where("entity_type = ?", f.EntityType)
	}
	if f.CampusID != "" {
		query = query.Where("campus_id = ?", f.CampusID)
	}
	if f.Action != "" {
		query = query.Where("action = ?", f.Action)
	}
	if f.ActorUserID != "" {
		query = query.Where("actor_user_id = ?", f.ActorUserID)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []entryRow
	if err := query.Order("created_at DESC, id DESC").Offset(p.Offset()).Limit(p.Size).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	items := make([]domain.Entry, 0, len(rows))
	for _, row := range rows {
		items = append(items, domain.Entry{
			ID: row.ID, EntityType: row.EntityType, EntityID: row.EntityID, Action: row.Action,
			ActorType: row.ActorType, ActorUserID: row.ActorUserID, DepartmentID: row.DepartmentID, CampusID: row.CampusID,
			ActorRoles: row.ActorRoles, Details: row.Details, CreatedAt: row.CreatedAt.UTC(),
		})
	}
	return items, total, nil
}
