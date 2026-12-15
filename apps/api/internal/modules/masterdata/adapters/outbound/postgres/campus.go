package postgres

import (
	"context"
	"errors"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type campusRow struct {
	ID                   string `gorm:"default:gen_random_uuid()"`
	Code                 string
	NameTH               string `gorm:"column:name_th"`
	NameEN               string `gorm:"column:name_en"`
	CenterLat, CenterLng float64
	MinLat, MaxLat       float64
	MinLng, MaxLng       float64
	DefaultZoom          int
	IsActive             bool
}

type campusRepository struct {
	repository[domain.Campus, campusRow]
}

func Campuses(db *database.Connection) application.CampusRepository {
	return campusRepository{repository[domain.Campus, campusRow]{
		db, "campuses", " OR strpos(lower(code), lower(@needle)) > 0 OR strpos(lower(name_en), lower(@needle)) > 0",
		func(c campusRow) domain.Campus { return domain.Campus(c) },
		func(c domain.Campus) campusRow { return campusRow(c) },
		func(c domain.Campus) map[string]any {
			return map[string]any{
				"code": c.Code, "name_th": c.NameTH, "name_en": c.NameEN, "is_active": c.IsActive,
				"center_lat": c.CenterLat, "center_lng": c.CenterLng, "default_zoom": c.DefaultZoom,
				"min_lat": c.MinLat, "max_lat": c.MaxLat, "min_lng": c.MinLng, "max_lng": c.MaxLng,
			}
		},
		func(c domain.Campus) string { return c.ID },
	}}
}

func (r campusRepository) All(ctx context.Context) ([]domain.Campus, error) {
	return r.rows(r.query(ctx))
}

func (r campusRepository) ReportCampus(ctx context.Context, id string) (domain.Campus, error) {
	q := r.query(ctx).Clauses(clause.Locking{Strength: "SHARE"})
	if id == "" {
		q = q.Where("is_active").Order("lower(code) <> 'bkn', lower(code), id")
	} else {
		q = q.Where("id = ?", id)
	}
	var row campusRow
	err := q.Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.Campus{}, apperror.NotFound
	}
	return domain.Campus(row), err
}
