package application

import (
	"context"
	"encoding/json"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type Store interface {
	Department(context.Context, string, int, string) (json.RawMessage, error)
	Admin(context.Context, int, domain.Filter) (json.RawMessage, error)
}

type Service struct{ Store Store }

func (s Service) Department(ctx context.Context, id string, period string) (json.RawMessage, error) {
	days, valid := (domain.Filter{Period: period}).Days()
	if !valid {
		return nil, apperror.Invalid
	}
	return s.Store.Department(ctx, id, days, period)
}

func (s Service) Admin(ctx context.Context, f domain.Filter) (json.RawMessage, error) {
	if !f.Valid() {
		return nil, apperror.Invalid
	}
	days, _ := f.Days()
	return s.Store.Admin(ctx, days, f)
}
