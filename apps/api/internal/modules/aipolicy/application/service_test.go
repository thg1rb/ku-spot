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
	active        domain.PolicyRecord
	history       []domain.PolicyRecord
	samples       []domain.Sample
	modelSettings *domain.ModelSettings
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

func (r *stubRepo) LockModelSettings(context.Context) error {
	return nil
}

func (r *stubRepo) GetModelSettings(context.Context) (domain.ModelSettings, error) {
	if r.modelSettings != nil {
		return *r.modelSettings, nil
	}
	return domain.ModelSettings{
		TriageModel: domain.DefaultTriageModel,
		UpdatedAt:   time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC),
	}, nil
}

func (r *stubRepo) UpdateModelSettings(_ context.Context, model, updatedBy string, updatedAt time.Time) (domain.ModelSettings, error) {
	s := domain.ModelSettings{
		TriageModel: model,
		UpdatedBy:   &updatedBy,
		UpdatedAt:   updatedAt,
	}
	r.modelSettings = &s
	return s, nil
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
			Weights:                   ticket.SeverityWeights{SafetyRisk: 0.5, OperationalImpact: 0.25, AffectedScope: 0.15, Urgency: 0.10},
			Thresholds:                ticket.SeverityThresholds{Medium: 0.75, High: 1.5, Critical: 2.25},
			SafetyOverride:            true,
			DepartmentMinConfidence:   0.45,
			MaxRecommendedDepartments: 3,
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

func TestModelSettingsWorkflowAndAudit(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 13, 9, 0, 0, 0, time.UTC)
	repo := &stubRepo{}
	auditor := &stubAudit{}
	svc := New(repo, stubTx{}, auditor, func() time.Time { return now })

	nonAdmin := AdminActor{ID: "u1", Roles: []string{"REPORTER"}, ExclusiveAdmin: false}
	if _, err := svc.GetModelSettings(t.Context(), nonAdmin); err == nil {
		t.Fatal("expected forbidden for non-admin get")
	}
	if _, err := svc.UpdateModelSettings(t.Context(), nonAdmin, "gemini-3.5-pro"); err == nil {
		t.Fatal("expected forbidden for non-admin update")
	}

	admin := AdminActor{ID: "admin-1", Roles: []string{"ADMINISTRATOR"}, ExclusiveAdmin: true}
	initial, err := svc.GetModelSettings(t.Context(), admin)
	if err != nil || initial.TriageModel != domain.DefaultTriageModel || initial.EmbeddingModel != domain.LockedEmbeddingModel {
		t.Fatalf("unexpected initial settings: %+v, err=%v", initial, err)
	}

	if _, err := svc.UpdateModelSettings(t.Context(), admin, "gpt-4o"); err == nil {
		t.Fatal("expected 422 for unallowlisted model")
	}

	updated, err := svc.UpdateModelSettings(t.Context(), admin, "gemini-3.5-pro")
	if err != nil || updated.TriageModel != "gemini-3.5-pro" || len(auditor.entries) != 1 || auditor.entries[0].Action != "UPDATE_AI_MODEL_SETTING" {
		t.Fatalf("unexpected update result: %+v, audit=%+v, err=%v", updated, auditor.entries, err)
	}
	if got := svc.ActiveTriageModel(t.Context()); got != "gemini-3.5-pro" {
		t.Fatalf("ActiveTriageModel = %q, want gemini-3.5-pro", got)
	}

	// No-op update with same model preserves timestamp and avoids duplicate audit row
	noop, err := svc.UpdateModelSettings(t.Context(), admin, "gemini-3.5-pro")
	if err != nil || noop.TriageModel != "gemini-3.5-pro" || len(auditor.entries) != 1 {
		t.Fatalf("unexpected no-op result: %+v, audit=%+v, err=%v", noop, auditor.entries, err)
	}
}

func TestModelCatalogSyncWithEnvDefaults(t *testing.T) {
	t.Parallel()
	repo := &stubRepo{}
	svc := New(repo, stubTx{}, &stubAudit{}, time.Now)
	svc.SetModelCatalog(domain.NewModelCatalog("gemini-2.5-flash", "gemini-embedding-2", []string{"gemini-2.5-flash"}))

	admin := AdminActor{ID: "admin-1", Roles: []string{"ADMINISTRATOR"}, ExclusiveAdmin: true}
	settings, err := svc.GetModelSettings(t.Context(), admin)
	if err != nil || settings.TriageModel != "gemini-2.5-flash" {
		t.Fatalf("expected custom default gemini-2.5-flash when seed is untouched, got %+v, err=%v", settings, err)
	}
	if got := svc.ActiveTriageModel(t.Context()); got != "" {
		t.Fatalf("expected empty ActiveTriageModel before explicit admin override, got %q", got)
	}
}
