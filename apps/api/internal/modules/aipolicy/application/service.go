package application

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/domain"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type Repository interface {
	GetActive(ctx context.Context) (domain.PolicyRecord, error)
	List(ctx context.Context) ([]domain.PolicyRecord, error)
	CreateAndActivate(ctx context.Context, record domain.PolicyRecord) (domain.PolicyRecord, error)
	ActivateByID(ctx context.Context, id string) (domain.PolicyRecord, error)
	ListConfirmedSamples(ctx context.Context, from, to *time.Time) ([]domain.Sample, error)
	LockModelSettings(ctx context.Context) error
	GetModelSettings(ctx context.Context) (domain.ModelSettings, error)
	UpdateModelSettings(ctx context.Context, model, updatedBy string, updatedAt time.Time) (domain.ModelSettings, error)
}

type Transactions interface {
	WithTx(ctx context.Context, run func(context.Context) error) error
}

type AuditRecorder interface {
	Record(ctx context.Context, entry audit.Entry) error
}

type AdminActor struct {
	ID             string
	Roles          []string
	ExclusiveAdmin bool
}

type Service struct {
	repo    Repository
	tx      Transactions
	audit   AuditRecorder
	now     func() time.Time
	catalog domain.ModelCatalog
}

func New(repo Repository, tx Transactions, auditRecorder AuditRecorder, clock func() time.Time) *Service {
	if clock == nil {
		clock = time.Now
	}
	return &Service{
		repo:    repo,
		tx:      tx,
		audit:   auditRecorder,
		now:     clock,
		catalog: domain.DefaultModelCatalog(),
	}
}

func (s *Service) SetModelCatalog(catalog domain.ModelCatalog) {
	if s == nil {
		return
	}
	s.catalog = catalog
}

type State struct {
	ActivePolicy domain.PolicyRecord   `json:"activePolicy"`
	History      []domain.PolicyRecord `json:"history"`
}

type SimulateInput struct {
	Policy             ticket.SeverityPolicy
	FromDate           *time.Time
	ToDate             *time.Time
	UnderTriagePenalty float64
}

type ApplyInput struct {
	Policy          ticket.SeverityPolicy
	Note            string
	MetricsSnapshot *domain.EvaluationMetrics
}

func (s *Service) ActivePolicy(ctx context.Context) ticket.SeverityPolicy {
	if s == nil || s.repo == nil {
		return ticket.DefaultSeverityPolicy()
	}
	rec, err := s.repo.GetActive(ctx)
	if err != nil {
		return ticket.DefaultSeverityPolicy()
	}
	return rec.Policy
}

func (s *Service) GetState(ctx context.Context, actor AdminActor) (State, error) {
	if err := requireAdmin(actor); err != nil {
		return State{}, err
	}
	active, err := s.repo.GetActive(ctx)
	if err != nil {
		if errors.Is(err, domain.ErrPolicyNotFound) {
			active = domain.PolicyRecord{Version: 1, IsActive: true, Policy: ticket.DefaultSeverityPolicy()}
		} else {
			return State{}, err
		}
	}
	history, err := s.repo.List(ctx)
	if err != nil {
		return State{}, err
	}
	return State{
		ActivePolicy: active,
		History:      history,
	}, nil
}

func (s *Service) Simulate(ctx context.Context, actor AdminActor, input SimulateInput) (domain.SimulationComparison, error) {
	if err := requireAdmin(actor); err != nil {
		return domain.SimulationComparison{}, err
	}
	if err := domain.ValidatePolicy(input.Policy); err != nil {
		return domain.SimulationComparison{}, apperror.New(422, "INVALID_SEVERITY_POLICY", err.Error())
	}
	penalty, err := domain.ResolvePenalty(input.UnderTriagePenalty)
	if err != nil {
		return domain.SimulationComparison{}, apperror.New(422, "INVALID_SEVERITY_POLICY", err.Error())
	}
	if input.FromDate != nil && input.ToDate != nil && input.FromDate.After(*input.ToDate) {
		return domain.SimulationComparison{}, apperror.New(422, "INVALID_SEVERITY_POLICY", "fromDate must be on or before toDate")
	}
	baseline := s.ActivePolicy(ctx)
	samples, err := s.repo.ListConfirmedSamples(ctx, input.FromDate, input.ToDate)
	if err != nil {
		return domain.SimulationComparison{}, err
	}
	comp, err := domain.ComparePolicies(samples, baseline, input.Policy, penalty)
	if err != nil {
		return domain.SimulationComparison{}, apperror.New(422, "INVALID_SEVERITY_POLICY", err.Error())
	}
	return comp, nil
}

func (s *Service) Apply(ctx context.Context, actor AdminActor, input ApplyInput) (domain.PolicyRecord, error) {
	if err := requireAdmin(actor); err != nil {
		return domain.PolicyRecord{}, err
	}
	if err := domain.ValidatePolicy(input.Policy); err != nil {
		return domain.PolicyRecord{}, apperror.New(422, "INVALID_SEVERITY_POLICY", err.Error())
	}
	note := strings.TrimSpace(input.Note)
	if utf8.RuneCountInString(note) > 500 {
		return domain.PolicyRecord{}, apperror.New(422, "INVALID_SEVERITY_POLICY", "note must not exceed 500 characters")
	}
	input.Note = note
	input.Policy.Weights = domain.NormalizeWeights(input.Policy.Weights)
	input.Policy.FactorGuide = domain.NormalizeFactorGuide(input.Policy.FactorGuide)

	actorID := actor.ID
	var saved domain.PolicyRecord
	err := s.tx.WithTx(ctx, func(txCtx context.Context) error {
		created, err := s.repo.CreateAndActivate(txCtx, domain.PolicyRecord{
			IsActive:        true,
			Policy:          input.Policy,
			Note:            strings.TrimSpace(input.Note),
			MetricsSnapshot: input.MetricsSnapshot,
			CreatedBy:       &actorID,
			CreatedAt:       s.now().UTC(),
		})
		if err != nil {
			return err
		}
		saved = created
		if s.audit == nil {
			return nil
		}
		return s.audit.Record(txCtx, audit.Entry{
			EntityType:  "AI_POLICY",
			EntityID:    created.ID,
			Action:      "APPLY_AI_SEVERITY_POLICY",
			ActorType:   "USER",
			ActorUserID: &actorID,
			ActorRoles:  actor.Roles,
			Details: map[string]any{
				"version":                   created.Version,
				"weights":                   created.Policy.Weights,
				"thresholds":                created.Policy.Thresholds,
				"safetyOverride":            created.Policy.SafetyOverride,
				"factorGuide":               created.Policy.FactorGuide,
				"departmentMinConfidence":   created.Policy.DepartmentMinConfidence,
				"maxRecommendedDepartments": created.Policy.MaxRecommendedDepartments,
				"note":                      created.Note,
			},
			CreatedAt: s.now().UTC(),
		})
	})
	return saved, err
}

func (s *Service) Activate(ctx context.Context, actor AdminActor, id string) (domain.PolicyRecord, error) {
	if err := requireAdmin(actor); err != nil {
		return domain.PolicyRecord{}, err
	}
	actorID := actor.ID
	var activated domain.PolicyRecord
	err := s.tx.WithTx(ctx, func(txCtx context.Context) error {
		rec, err := s.repo.ActivateByID(txCtx, id)
		if err != nil {
			if errors.Is(err, domain.ErrPolicyNotFound) {
				return apperror.NotFound
			}
			return err
		}
		activated = rec
		if s.audit == nil {
			return nil
		}
		return s.audit.Record(txCtx, audit.Entry{
			EntityType:  "AI_POLICY",
			EntityID:    rec.ID,
			Action:      "ACTIVATE_AI_SEVERITY_POLICY",
			ActorType:   "USER",
			ActorUserID: &actorID,
			ActorRoles:  actor.Roles,
			Details: map[string]any{
				"version":        rec.Version,
				"weights":        rec.Policy.Weights,
				"thresholds":     rec.Policy.Thresholds,
				"safetyOverride": rec.Policy.SafetyOverride,
			},
			CreatedAt: s.now().UTC(),
		})
	})
	return activated, err
}

func (s *Service) resolveEffectiveModelSettings(raw domain.ModelSettings) domain.ModelSettings {
	effectiveModel := strings.TrimSpace(raw.TriageModel)
	if raw.UpdatedBy == nil || !s.catalog.IsAllowed(effectiveModel) {
		effectiveModel = s.catalog.DefaultTriageModel
	}
	allowed := make([]domain.ModelOption, len(s.catalog.AllowedModels))
	copy(allowed, s.catalog.AllowedModels)
	return domain.ModelSettings{
		TriageModel:    effectiveModel,
		EmbeddingModel: s.catalog.LockedEmbeddingModel,
		AllowedModels:  allowed,
		UpdatedBy:      raw.UpdatedBy,
		UpdatedAt:      raw.UpdatedAt,
	}
}

func (s *Service) ActiveTriageModel(ctx context.Context) string {
	if s == nil || s.repo == nil {
		return ""
	}
	raw, err := s.repo.GetModelSettings(ctx)
	if err != nil || raw.UpdatedBy == nil {
		return ""
	}
	trimmed := strings.TrimSpace(raw.TriageModel)
	if !s.catalog.IsAllowed(trimmed) {
		return ""
	}
	return trimmed
}

func (s *Service) GetModelSettings(ctx context.Context, actor AdminActor) (domain.ModelSettings, error) {
	if err := requireAdmin(actor); err != nil {
		return domain.ModelSettings{}, err
	}
	raw, err := s.repo.GetModelSettings(ctx)
	if err != nil {
		return domain.ModelSettings{}, err
	}
	return s.resolveEffectiveModelSettings(raw), nil
}

func (s *Service) UpdateModelSettings(ctx context.Context, actor AdminActor, triageModel string) (domain.ModelSettings, error) {
	if err := requireAdmin(actor); err != nil {
		return domain.ModelSettings{}, err
	}
	trimmed := strings.TrimSpace(triageModel)
	if !s.catalog.IsAllowed(trimmed) {
		return domain.ModelSettings{}, apperror.New(422, "INVALID_AI_MODEL", domain.ErrInvalidTriageModel.Error())
	}
	actorID := actor.ID
	now := s.now().UTC()
	var updated domain.ModelSettings
	err := s.tx.WithTx(ctx, func(txCtx context.Context) error {
		if err := s.repo.LockModelSettings(txCtx); err != nil {
			return err
		}
		rawPrev, err := s.repo.GetModelSettings(txCtx)
		if err != nil {
			return err
		}
		prev := s.resolveEffectiveModelSettings(rawPrev)
		if !rawPrev.UpdatedAt.IsZero() && prev.TriageModel == trimmed {
			updated = prev
			return nil
		}
		res, err := s.repo.UpdateModelSettings(txCtx, trimmed, actorID, now)
		if err != nil {
			return err
		}
		updated = s.resolveEffectiveModelSettings(res)
		if s.audit == nil {
			return nil
		}
		return s.audit.Record(txCtx, audit.Entry{
			EntityType:  "AI_POLICY",
			EntityID:    domain.ModelSettingsRowID,
			Action:      "UPDATE_AI_MODEL_SETTING",
			ActorType:   "USER",
			ActorUserID: &actorID,
			ActorRoles:  actor.Roles,
			Details: map[string]any{
				"previousTriageModel": prev.TriageModel,
				"triageModel":         updated.TriageModel,
				"embeddingModel":      updated.EmbeddingModel,
			},
			CreatedAt: now,
		})
	})
	return updated, err
}

func requireAdmin(actor AdminActor) error {
	if !actor.ExclusiveAdmin || actor.ID == "" {
		return apperror.Forbidden
	}
	return nil
}
