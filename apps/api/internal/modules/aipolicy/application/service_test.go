package application

import (
	"context"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/domain"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type stubRepo struct {
	active  domain.PolicyRecord
	history []domain.PolicyRecord
	samples []domain.Sample
}

func (r *stubRepo) GetActive(context.Context) (domain.PolicyRecord, error) {
	if r.active.Version == 0 {
		return domain.PolicyRecord{}, domain.ErrPolicyNotFound
	}
	return r.active, nil
}

func (r *stubRepo) List(context.Context) ([]domain.PolicyRecord, error) {
	return r.history, nil
}

func (r *stubRepo) CreateAndActivate(_ context.Context, rec domain.PolicyRecord) (domain.PolicyRecord, error) {
	rec.ID = "policy-v2"
	rec.Version = len(r.history) + 1
	r.active = rec
	r.history = append([]domain.PolicyRecord{rec}, r.history...)
	return rec, nil
}

func (r *stubRepo) ActivateByID(_ context.Context, id string) (domain.PolicyRecord, error) {
	for i := range r.history {
		if r.history[i].ID == id {
			r.history[i].IsActive = true
			r.active = r.history[i]
			return r.history[i], nil
		}
	}
	return domain.PolicyRecord{}, domain.ErrPolicyNotFound
}

func (r *stubRepo) ListConfirmedSamples(context.Context, *time.Time, *time.Time) ([]domain.Sample, error) {
	return r.samples, nil
}

func (r *stubRepo) CountConfirmedSamples(context.Context) (int64, error) {
	return int64(len(r.samples)), nil
}

type stubTx struct{}

func (stubTx) WithTx(ctx context.Context, run func(context.Context) error) error { return run(ctx) }

type stubAudit struct{ entries []audit.Entry }

func (a *stubAudit) Record(_ context.Context, e audit.Entry) error {
	a.entries = append(a.entries, e)
	return nil
}

func TestServiceWorkflowAndAudit(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	v1 := domain.PolicyRecord{ID: "policy-v1", Version: 1, IsActive: true, Policy: ticket.DefaultSeverityPolicy(), CreatedAt: now}
	repo := &stubRepo{active: v1, history: []domain.PolicyRecord{v1}}
	auditor := &stubAudit{}
	svc := New(repo, stubTx{}, auditor, func() time.Time { return now })

	nonAdmin := AdminActor{ID: "u1", Roles: []string{"REPORTER"}, ExclusiveAdmin: false}
	if _, err := svc.GetState(t.Context(), nonAdmin); err == nil {
		t.Fatal("expected forbidden for non-admin")
	}

	admin := AdminActor{ID: "admin-1", Roles: []string{"ADMINISTRATOR"}, ExclusiveAdmin: true}
	state, err := svc.GetState(t.Context(), admin)
	if err != nil || state.ActivePolicy.Version != 1 {
		t.Fatalf("unexpected GetState: %+v, err=%v", state, err)
	}

	// Apply v2
	applied, err := svc.Apply(t.Context(), admin, ApplyInput{
		Policy: ticket.SeverityPolicy{
			Weights:        ticket.SeverityWeights{SafetyRisk: 0.5, OperationalImpact: 0.25, AffectedScope: 0.15, Urgency: 0.10},
			Thresholds:     ticket.SeverityThresholds{Medium: 0.75, High: 1.5, Critical: 2.25},
			SafetyOverride: true,
		},
		Note: "Test calibration",
	})
	if err != nil || applied.Version != 2 || len(auditor.entries) != 1 || auditor.entries[0].Action != "APPLY_AI_SEVERITY_POLICY" {
		t.Fatalf("unexpected Apply result: %+v, audit=%+v, err=%v", applied, auditor.entries, err)
	}

	// Rollback to v1
	activated, err := svc.Activate(t.Context(), admin, "policy-v1")
	if err != nil || activated.Version != 1 || len(auditor.entries) != 2 || auditor.entries[1].Action != "ACTIVATE_AI_SEVERITY_POLICY" {
		t.Fatalf("unexpected Activate result: %+v, audit=%+v, err=%v", activated, auditor.entries, err)
	}
}
