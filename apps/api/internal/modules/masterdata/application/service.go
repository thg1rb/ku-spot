package application

import (
	"context"
	"errors"
	"maps"
	"slices"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	data "github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type Filter struct {
	CampusID string
	Search   string
	IsActive *bool
	Type     data.LocationType
}

type Repository[T any] interface {
	List(context.Context, Filter, pagination.Query) ([]T, int64, error)
	Active(context.Context) ([]T, error)
	Lock(context.Context, string) (T, error)
	Insert(context.Context, T) (T, error)
	Update(context.Context, T) error
}

type TxManager interface {
	WithTx(context.Context, func(context.Context) error) error
}

type AuditRecorder interface {
	Record(context.Context, audit.Entry) error
}

type resource[T any] struct {
	repo      Repository[T]
	normalize func(*T) error
	snapshot  func(T) map[string]any
	id        func(T) string
	entity    string
	tx        TxManager
	audit     AuditRecorder
	scope     func(*T) *string
}

type CampusRepository interface {
	Repository[data.Campus]
	All(context.Context) ([]data.Campus, error)
	ReportCampus(context.Context, string) (data.Campus, error)
}

type Service struct {
	campuses    resource[data.Campus]
	registry    CampusRepository
	categories  resource[data.Category]
	departments resource[data.Department]
	locations   resource[data.CampusLocation]
}

func New(categories Repository[data.Category], departments Repository[data.Department], locations Repository[data.CampusLocation], campuses CampusRepository, tx TxManager, recorder AuditRecorder) *Service {
	return &Service{
		registry: campuses,
		campuses: resource[data.Campus]{campuses, (*data.Campus).Normalize, data.Campus.Snapshot,
			func(c data.Campus) string { return c.ID }, "CAMPUS", tx, recorder, nil},
		categories: resource[data.Category]{categories, (*data.Category).Normalize, func(c data.Category) map[string]any {
			return map[string]any{"name": c.Name, "description": c.Description, "isActive": c.IsActive}
		}, func(c data.Category) string { return c.ID }, "CATEGORY", tx, recorder, nil},
		departments: resource[data.Department]{departments, (*data.Department).Normalize, func(d data.Department) map[string]any {
			return map[string]any{"name": d.Name, "responsibilityScope": d.ResponsibilityScope, "isActive": d.IsActive}
		}, func(d data.Department) string { return d.ID }, "DEPARTMENT", tx, recorder, func(d *data.Department) *string { return &d.CampusID }},
		locations: resource[data.CampusLocation]{locations, (*data.CampusLocation).Normalize, func(l data.CampusLocation) map[string]any {
			return map[string]any{"name": l.Name, "type": l.Type, "lat": l.Lat, "lng": l.Lng, "isActive": l.IsActive}
		}, func(l data.CampusLocation) string { return l.ID }, "LOCATION", tx, recorder, func(l *data.CampusLocation) *string { return &l.CampusID }},
	}
}

type PublicMasterData struct {
	Campuses    []data.Campus
	Categories  []data.Category
	Departments []data.Department
	Locations   []data.CampusLocation
}

func (s *Service) GetPublicMasterData(ctx context.Context, campusID string) (PublicMasterData, error) {
	var result PublicMasterData
	var err error
	if result.Campuses, err = s.registry.All(ctx); err != nil {
		return result, err
	}
	if result.Categories, err = s.categories.repo.Active(ctx); err != nil {
		return result, err
	}
	if result.Departments, err = s.departments.repo.Active(ctx); err != nil {
		return result, err
	}
	if result.Locations, err = s.locations.repo.Active(ctx); err != nil {
		return result, err
	}
	activeCampuses := make(map[string]bool, len(result.Campuses))
	for _, campus := range result.Campuses {
		activeCampuses[campus.ID] = campus.IsActive
	}
	result.Departments = slices.DeleteFunc(result.Departments, func(dept data.Department) bool {
		if campusID != "" {
			return dept.CampusID != campusID
		}
		return !activeCampuses[dept.CampusID]
	})
	result.Locations = slices.DeleteFunc(result.Locations, func(loc data.CampusLocation) bool {
		if campusID != "" {
			return loc.CampusID != campusID
		}
		return !activeCampuses[loc.CampusID]
	})
	return result, nil
}

func (r resource[T]) scopeRequest(actor domain.User, campusID *string) error {
	if actor.IsExclusiveAdmin() {
		return nil
	}
	if r.scope == nil || !actor.IsCampusAdmin() || (*campusID != "" && *campusID != *actor.AdminCampusID) {
		return apperror.Forbidden
	}
	*campusID = *actor.AdminCampusID
	return nil
}

func (r resource[T]) list(ctx context.Context, actor domain.User, filter Filter, page pagination.Query) (pagination.Result[T], error) {
	if err := r.scopeRequest(actor, &filter.CampusID); err != nil {
		return pagination.Result[T]{}, err
	}
	items, total, err := r.repo.List(ctx, filter, page)
	return pagination.New(page, items, total), err
}

func (r resource[T]) create(ctx context.Context, actor domain.User, value T) (T, error) {
	campus := new(string)
	if r.scope != nil {
		campus = r.scope(&value)
	}
	if err := r.scopeRequest(actor, campus); err != nil {
		return value, err
	}
	if r.scope != nil && *campus == "" {
		return value, data.ErrCampusRequired
	}
	if err := r.normalize(&value); err != nil {
		return value, err
	}
	var result T
	err := r.tx.WithTx(ctx, func(ctx context.Context) error {
		var err error
		result, err = r.repo.Insert(ctx, value)
		if err != nil {
			return err
		}
		return r.record(ctx, actor, "CREATE", nil, result)
	})
	return result, err
}

func (r resource[T]) update(ctx context.Context, actor domain.User, id string, apply func(*T)) (T, error) {
	var result T
	if err := r.scopeRequest(actor, new(string)); err != nil {
		return result, err
	}
	err := r.tx.WithTx(ctx, func(ctx context.Context) error {
		current, err := r.repo.Lock(ctx, id)
		if err != nil {
			return err
		}
		before := r.snapshot(current)
		if err := r.applyUpdate(actor, id, &current, apply); err != nil {
			return err
		}
		if err := r.normalize(&current); err != nil {
			return err
		}
		if maps.Equal(before, r.snapshot(current)) {
			result = current
			return nil
		}
		if err := r.repo.Update(ctx, current); err != nil {
			return err
		}
		result = current
		return r.record(ctx, actor, "UPDATE", before, result)
	})
	return result, err
}

func (r resource[T]) applyUpdate(actor domain.User, id string, current *T, apply func(*T)) error {
	originalCampus := ""
	if r.scope != nil {
		originalCampus = *r.scope(current)
		if err := r.scopeRequest(actor, &originalCampus); err != nil {
			return err
		}
	}
	apply(current)
	if r.id(*current) != id || (r.scope != nil && *r.scope(current) != originalCampus) {
		return apperror.Invalid
	}
	return nil
}

func (r resource[T]) record(ctx context.Context, actor domain.User, action string, before map[string]any, after T) error {
	var campusID *string
	if r.scope != nil {
		campusID = r.scope(&after)
	} else if r.entity == "CAMPUS" {
		id := r.id(after)
		campusID = &id
	}
	return r.audit.Record(ctx, audit.Entry{
		CampusID:   campusID,
		EntityType: r.entity, EntityID: r.id(after), Action: action + "_" + r.entity,
		ActorType: "USER", ActorUserID: &actor.ID, ActorRoles: []string{string(actor.Roles[0])},
		Details: map[string]any{"before": before, "after": r.snapshot(after)},
	})
}

func (s *Service) ListCategories(ctx context.Context, actor domain.User, filter Filter, page pagination.Query) (pagination.Result[data.Category], error) {
	return s.categories.list(ctx, actor, filter, page)
}

func (s *Service) CreateCategory(ctx context.Context, actor domain.User, value data.Category) (data.Category, error) {
	value.ID = ""
	value.IsActive = true
	return s.categories.create(ctx, actor, value)
}

func (s *Service) UpdateCategory(ctx context.Context, actor domain.User, id string, apply func(*data.Category)) (data.Category, error) {
	return s.categories.update(ctx, actor, id, apply)
}

func (s *Service) ListDepartments(ctx context.Context, actor domain.User, filter Filter, page pagination.Query) (pagination.Result[data.Department], error) {
	return s.departments.list(ctx, actor, filter, page)
}

func (s *Service) CreateDepartment(ctx context.Context, actor domain.User, value data.Department) (data.Department, error) {
	value.ID = ""
	value.IsActive = true
	return s.departments.create(ctx, actor, value)
}

func (s *Service) UpdateDepartment(ctx context.Context, actor domain.User, id string, apply func(*data.Department)) (data.Department, error) {
	return s.departments.update(ctx, actor, id, apply)
}

func (s *Service) ListLocations(ctx context.Context, actor domain.User, filter Filter, page pagination.Query) (pagination.Result[data.CampusLocation], error) {
	return s.locations.list(ctx, actor, filter, page)
}

func (s *Service) CreateLocation(ctx context.Context, actor domain.User, value data.CampusLocation) (data.CampusLocation, error) {
	value.ID = ""
	value.IsActive = true
	return s.locations.create(ctx, actor, value)
}

func (s *Service) UpdateLocation(ctx context.Context, actor domain.User, id string, apply func(*data.CampusLocation)) (data.CampusLocation, error) {
	return s.locations.update(ctx, actor, id, apply)
}

// IsActiveLocation checks and locks the location for the caller's write transaction.
func (s *Service) IsActiveLocation(ctx context.Context, id string) (bool, error) {
	location, err := s.locations.repo.Lock(ctx, id)
	if errors.Is(err, data.ErrNotFound) {
		return false, nil
	}
	return location.IsActive, err
}

func (s *Service) ActiveLocations(ctx context.Context) ([]data.CampusLocation, error) {
	return s.locations.repo.Active(ctx)
}

func (s *Service) ActiveCategories(ctx context.Context) ([]data.Category, error) {
	return s.categories.repo.Active(ctx)
}

func (s *Service) ActiveDepartments(ctx context.Context) ([]data.Department, error) {
	return s.departments.repo.Active(ctx)
}

func (s *Service) IsActiveCategory(ctx context.Context, id string) (bool, error) {
	_, active, err := s.ActiveCategoryName(ctx, id)
	return active, err
}

func (s *Service) ActiveCategoryName(ctx context.Context, id string) (string, bool, error) {
	item, err := s.categories.repo.Lock(ctx, id)
	if errors.Is(err, data.ErrNotFound) {
		return "", false, nil
	}
	return item.Name, item.IsActive, err
}

func (s *Service) IsActiveDepartment(ctx context.Context, id string) (bool, error) {
	item, err := s.departments.repo.Lock(ctx, id)
	if errors.Is(err, data.ErrNotFound) {
		return false, nil
	}
	return item.IsActive, err
}

func (s *Service) ListCampuses(ctx context.Context, actor domain.User, filter Filter, page pagination.Query) (pagination.Result[data.Campus], error) {
	return s.campuses.list(ctx, actor, filter, page)
}

func (s *Service) CreateCampus(ctx context.Context, actor domain.User, value data.Campus) (data.Campus, error) {
	value.ID = ""
	value.IsActive = true
	return s.campuses.create(ctx, actor, value)
}

func (s *Service) UpdateCampus(ctx context.Context, actor domain.User, id string, apply func(*data.Campus)) (data.Campus, error) {
	return s.campuses.update(ctx, actor, id, apply)
}

func (s *Service) ReportCampus(ctx context.Context, id string) (data.Campus, error) {
	return s.registry.ReportCampus(ctx, id)
}
