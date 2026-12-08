package application

import (
	"context"
	"errors"
	"testing"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

func TestGetReportPropagatesLookupFailure(t *testing.T) {
	failure := errors.New("report lookup failed")
	repo := &cancelReportRepository{lookupError: failure}
	service := &Service{repo: repo}
	_, err := service.GetReport(t.Context(), reportOwner(), "report-existing")
	if !errors.Is(err, failure) {
		t.Fatalf("GetReport returned %v, want %v", err, failure)
	}
	if repo.locked {
		t.Fatal("read-only lookup locked the report")
	}
}

func TestCancelPendingReportStopsOnRepositoryFailure(t *testing.T) {
	failure := errors.New("report repository unavailable")
	tests := []struct {
		name   string
		repo   *cancelReportRepository
		writes int
	}{
		{name: "lookup", repo: &cancelReportRepository{lookupError: failure}},
		{name: "update", repo: &cancelReportRepository{updateError: failure}, writes: 1},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			auditor := &stubAuditRecorder{}
			service := &Service{
				repo: tc.repo, tx: stubTxManager{}, media: stubMedia{}, audit: auditor, now: time.Now,
			}
			got, err := service.CancelPendingReport(t.Context(), reportOwner(), "report-existing")
			if !errors.Is(err, failure) || got.ID != "" {
				t.Fatalf("CancelPendingReport returned (%+v, %v), want no report and %v", got, err, failure)
			}
			if !tc.repo.locked || tc.repo.writes != tc.writes || len(auditor.entries) != 0 {
				t.Fatalf("locked=%t writes=%d audit entries=%d", tc.repo.locked, tc.repo.writes, len(auditor.entries))
			}
			if tc.writes != 0 && tc.repo.lastStatus != domain.Cancelled {
				t.Fatalf("attempted status = %s, want %s", tc.repo.lastStatus, domain.Cancelled)
			}
		})
	}
}

func reportOwner() identity.User {
	return identity.User{ID: "user-1", IsActive: true, Roles: []identity.Role{identity.Reporter}}
}

type cancelReportRepository struct {
	stubAnalysisRepo
	lookupError, updateError error
	locked                   bool
	writes                   int
	lastStatus               domain.Status
}

func (r *cancelReportRepository) Find(ctx context.Context, id string, lock bool) (domain.Report, error) {
	r.locked = lock
	if r.lookupError != nil {
		return domain.Report{}, r.lookupError
	}
	return r.stubAnalysisRepo.Find(ctx, id, lock)
}

func (r *cancelReportRepository) Update(_ context.Context, report domain.Report) error {
	r.writes++
	r.lastStatus = report.Status
	return r.updateError
}
