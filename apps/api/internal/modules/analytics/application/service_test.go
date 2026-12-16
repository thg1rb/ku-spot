package application

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type recordedStore struct {
	department, period string
	days               int
}

func (s *recordedStore) Department(_ context.Context, id string, days int, period string) (json.RawMessage, error) {
	s.department, s.days, s.period = id, days, period
	return json.RawMessage(`{}`), nil
}

func (*recordedStore) Admin(context.Context, int, domain.Filter) (json.RawMessage, error) {
	panic("unexpected call to Admin")
}

func TestDepartmentPeriod(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		period string
		days   int
		valid  bool
	}{
		{period: "all", valid: true},
		{period: "7d", days: 7, valid: true},
		{period: "30d", days: 30, valid: true},
		{period: "14d"},
		{period: "ALL"},
	} {
		t.Run(tc.period, func(t *testing.T) {
			t.Parallel()
			store := &recordedStore{}
			_, err := (Service{Store: store}).Department(t.Context(), "facilities", tc.period)
			if !tc.valid {
				if !errors.Is(err, apperror.Invalid) || store.department != "" {
					t.Fatalf("invalid request reached store or returned the wrong error: %+v, %v", store, err)
				}
				return
			}
			if err != nil || store.department != "facilities" || store.period != tc.period || store.days != tc.days {
				t.Fatalf("unexpected store filters: %+v, %v", store, err)
			}
		})
	}
}
