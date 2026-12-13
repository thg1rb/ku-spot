package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"gorm.io/gorm"
)

type Repository struct {
	db *database.Connection
}

func New(db *database.Connection) *Repository {
	return &Repository{db: db}
}

type policyRow struct {
	ID                        string    `gorm:"column:id"`
	Version                   int       `gorm:"column:version"`
	IsActive                  bool      `gorm:"column:is_active"`
	WeightSafetyRisk          float64   `gorm:"column:weight_safety_risk"`
	WeightOperationalImpact   float64   `gorm:"column:weight_operational_impact"`
	WeightAffectedScope       float64   `gorm:"column:weight_affected_scope"`
	WeightUrgency             float64   `gorm:"column:weight_urgency"`
	ThresholdMedium           float64   `gorm:"column:threshold_medium"`
	ThresholdHigh             float64   `gorm:"column:threshold_high"`
	ThresholdCritical         float64   `gorm:"column:threshold_critical"`
	SafetyOverride            bool      `gorm:"column:safety_override"`
	RubricLow                 *string   `gorm:"column:rubric_low"`
	RubricMedium              *string   `gorm:"column:rubric_medium"`
	RubricHigh                *string   `gorm:"column:rubric_high"`
	RubricCritical            *string   `gorm:"column:rubric_critical"`
	DepartmentMinConfidence   float64   `gorm:"column:department_min_confidence"`
	MaxRecommendedDepartments int       `gorm:"column:max_recommended_departments"`
	Note                      *string   `gorm:"column:note"`
	MetricsSnapshot           []byte    `gorm:"column:metrics_snapshot"`
	CreatedBy                 *string   `gorm:"column:created_by"`
	CreatedAt                 time.Time `gorm:"column:created_at"`
}

func (r policyRow) toDomain() domain.PolicyRecord {
	var note string
	if r.Note != nil {
		note = *r.Note
	}
	var snapshot *domain.EvaluationMetrics
	if len(r.MetricsSnapshot) > 0 {
		var parsed domain.EvaluationMetrics
		if err := json.Unmarshal(r.MetricsSnapshot, &parsed); err == nil {
			snapshot = &parsed
		}
	}
	return domain.PolicyRecord{
		ID:       r.ID,
		Version:  r.Version,
		IsActive: r.IsActive,
		Policy: ticket.SeverityPolicy{
			Weights: ticket.SeverityWeights{
				SafetyRisk:        r.WeightSafetyRisk,
				OperationalImpact: r.WeightOperationalImpact,
				AffectedScope:     r.WeightAffectedScope,
				Urgency:           r.WeightUrgency,
			},
			Thresholds: ticket.SeverityThresholds{
				Medium:   r.ThresholdMedium,
				High:     r.ThresholdHigh,
				Critical: r.ThresholdCritical,
			},
			SafetyOverride:            r.SafetyOverride,
			Rubric:                    rowRubric(r.RubricLow, r.RubricMedium, r.RubricHigh, r.RubricCritical),
			DepartmentMinConfidence:   r.DepartmentMinConfidence,
			MaxRecommendedDepartments: r.MaxRecommendedDepartments,
		},
		Note:            note,
		MetricsSnapshot: snapshot,
		CreatedBy:       r.CreatedBy,
		CreatedAt:       r.CreatedAt,
	}
}

func (r *Repository) GetActive(ctx context.Context) (domain.PolicyRecord, error) {
	var row policyRow
	err := r.db.DB(ctx).
		Table("ai_triage_policies").
		Where("is_active = TRUE").
		Limit(1).
		Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.PolicyRecord{}, domain.ErrPolicyNotFound
	}
	if err != nil {
		return domain.PolicyRecord{}, err
	}
	return row.toDomain(), nil
}

func (r *Repository) List(ctx context.Context) ([]domain.PolicyRecord, error) {
	var rows []policyRow
	err := r.db.DB(ctx).
		Table("ai_triage_policies").
		Order("version DESC").
		Limit(50).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make([]domain.PolicyRecord, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.toDomain())
	}
	return out, nil
}

func (r *Repository) CreateAndActivate(ctx context.Context, record domain.PolicyRecord) (domain.PolicyRecord, error) {
	tx := r.db.DB(ctx)
	if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtext('ai_triage_policies'))").Error; err != nil {
		return domain.PolicyRecord{}, err
	}
	if err := tx.Table("ai_triage_policies").Where("is_active = TRUE").Update("is_active", false).Error; err != nil {
		return domain.PolicyRecord{}, err
	}
	var maxVersion int
	if err := tx.Table("ai_triage_policies").Select("COALESCE(MAX(version), 0)").Scan(&maxVersion).Error; err != nil {
		return domain.PolicyRecord{}, err
	}

	var snapshotBytes []byte
	if record.MetricsSnapshot != nil {
		encoded, err := json.Marshal(record.MetricsSnapshot)
		if err != nil {
			return domain.PolicyRecord{}, err
		}
		snapshotBytes = encoded
	}
	var notePtr *string
	if record.Note != "" {
		notePtr = &record.Note
	}

	lowPtr, medPtr, highPtr, critPtr := rubricPtrs(record.Policy.Rubric)
	var row policyRow
	err := tx.Raw(`
		INSERT INTO ai_triage_policies (
			version, is_active,
			weight_safety_risk, weight_operational_impact, weight_affected_scope, weight_urgency,
			threshold_medium, threshold_high, threshold_critical, safety_override,
			rubric_low, rubric_medium, rubric_high, rubric_critical,
			department_min_confidence, max_recommended_departments,
			note, metrics_snapshot, created_by, created_at
		) VALUES (?, TRUE, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		RETURNING id, version, is_active,
			weight_safety_risk, weight_operational_impact, weight_affected_scope, weight_urgency,
			threshold_medium, threshold_high, threshold_critical, safety_override,
			rubric_low, rubric_medium, rubric_high, rubric_critical,
			department_min_confidence, max_recommended_departments,
			note, metrics_snapshot, created_by, created_at
	`,
		maxVersion+1,
		record.Policy.Weights.SafetyRisk,
		record.Policy.Weights.OperationalImpact,
		record.Policy.Weights.AffectedScope,
		record.Policy.Weights.Urgency,
		record.Policy.Thresholds.Medium,
		record.Policy.Thresholds.High,
		record.Policy.Thresholds.Critical,
		record.Policy.SafetyOverride,
		lowPtr, medPtr, highPtr, critPtr,
		record.Policy.DepartmentMinConfidence,
		record.Policy.MaxRecommendedDepartments,
		notePtr,
		snapshotBytes,
		record.CreatedBy,
		record.CreatedAt,
	).Scan(&row).Error
	if err != nil {
		return domain.PolicyRecord{}, err
	}
	return row.toDomain(), nil
}

func (r *Repository) ActivateByID(ctx context.Context, id string) (domain.PolicyRecord, error) {
	tx := r.db.DB(ctx)
	if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtext('ai_triage_policies'))").Error; err != nil {
		return domain.PolicyRecord{}, err
	}
	var existing policyRow
	err := tx.Table("ai_triage_policies").Where("id = ?", id).Take(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return domain.PolicyRecord{}, domain.ErrPolicyNotFound
	}
	if err != nil {
		return domain.PolicyRecord{}, err
	}
	if err := tx.Table("ai_triage_policies").Where("is_active = TRUE").Update("is_active", false).Error; err != nil {
		return domain.PolicyRecord{}, err
	}
	var updated policyRow
	err = tx.Raw(`
		UPDATE ai_triage_policies
		SET is_active = TRUE
		WHERE id = ?
		RETURNING id, version, is_active,
			weight_safety_risk, weight_operational_impact, weight_affected_scope, weight_urgency,
			threshold_medium, threshold_high, threshold_critical, safety_override,
			rubric_low, rubric_medium, rubric_high, rubric_critical,
			department_min_confidence, max_recommended_departments,
			note, metrics_snapshot, created_by, created_at
	`, id).Scan(&updated).Error
	if err != nil {
		return domain.PolicyRecord{}, err
	}
	return updated.toDomain(), nil
}

func rowRubric(low, med, high, crit *string) *ticket.SeverityRubric {
	if low == nil && med == nil && high == nil && crit == nil {
		return nil
	}
	var out ticket.SeverityRubric
	if low != nil {
		out.Low = *low
	}
	if med != nil {
		out.Medium = *med
	}
	if high != nil {
		out.High = *high
	}
	if crit != nil {
		out.Critical = *crit
	}
	return &out
}

func rubricPtrs(r *ticket.SeverityRubric) (low, med, high, crit *string) {
	if r == nil {
		return nil, nil, nil, nil
	}
	opt := func(s string) *string {
		if s == "" {
			return nil
		}
		return &s
	}
	return opt(r.Low), opt(r.Medium), opt(r.High), opt(r.Critical)
}

type sampleRow struct {
	TicketID          string    `gorm:"column:id"`
	TicketNumber      string    `gorm:"column:ticket_number"`
	Title             string    `gorm:"column:title"`
	SafetyRisk        int       `gorm:"column:safety_risk"`
	OperationalImpact int       `gorm:"column:operational_impact"`
	AffectedScope     int       `gorm:"column:affected_scope"`
	Urgency           int       `gorm:"column:urgency"`
	Severity          string    `gorm:"column:severity"`
	ConfirmedAt       time.Time `gorm:"column:confirmed_at"`
}

const confirmedSampleFromSQL = `
	FROM tickets t
	CROSS JOIN LATERAL (
		SELECT asd.safety_risk, asd.operational_impact, asd.affected_scope, asd.urgency
		FROM reports r
		JOIN ai_analysis_runs ar ON ar.report_id = r.id
		JOIN ai_analysis_severity_details asd ON asd.analysis_run_id = ar.id
		WHERE r.ticket_id = t.id
			AND ar.status = 'COMPLETED'
			AND ar.created_at <= t.confirmed_at
		ORDER BY ar.is_outdated ASC, ar.created_at DESC, ar.id DESC
		LIMIT 1
	) ai
	WHERE t.confirmed_at IS NOT NULL
`

func (r *Repository) ListConfirmedSamples(ctx context.Context, from, to *time.Time) ([]domain.Sample, error) {
	var args []any
	whereExtra := ""
	if from != nil {
		whereExtra += " AND t.confirmed_at >= ?"
		args = append(args, *from)
	}
	if to != nil {
		whereExtra += " AND t.confirmed_at <= ?"
		args = append(args, *to)
	}
	query := `
		SELECT t.id, t.ticket_number, t.title,
			ai.safety_risk, ai.operational_impact, ai.affected_scope, ai.urgency,
			t.severity, t.confirmed_at
	` + confirmedSampleFromSQL + whereExtra + ` ORDER BY t.confirmed_at ASC, t.id ASC`

	var rows []sampleRow
	if err := r.db.DB(ctx).Raw(query, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]domain.Sample, 0, len(rows))
	for _, row := range rows {
		out = append(out, domain.Sample{
			TicketID:          row.TicketID,
			TicketNumber:      row.TicketNumber,
			Title:             row.Title,
			ConfirmedSeverity: ticket.Severity(row.Severity),
			ConfirmedAt:       row.ConfirmedAt,
			Factors: ticket.SeverityFactors{
				SafetyRisk:        row.SafetyRisk,
				OperationalImpact: row.OperationalImpact,
				AffectedScope:     row.AffectedScope,
				Urgency:           row.Urgency,
			},
		})
	}
	return out, nil
}

type modelSettingsRow struct {
	TriageModel string    `gorm:"column:triage_model"`
	UpdatedBy   *string   `gorm:"column:updated_by"`
	UpdatedAt   time.Time `gorm:"column:updated_at"`
}

func (r *Repository) GetModelSettings(ctx context.Context) (domain.ModelSettings, error) {
	var row modelSettingsRow
	err := r.db.DB(ctx).Raw(`
		SELECT triage_model, updated_by::text, updated_at
		FROM ai_model_settings
		WHERE id = 1
	`).Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.ModelSettings{
				TriageModel:    domain.DefaultTriageModel,
				EmbeddingModel: domain.LockedEmbeddingModel,
				AllowedModels:  domain.AllowedTriageModels(),
			}, nil
		}
		return domain.ModelSettings{}, err
	}
	return domain.ModelSettings{
		TriageModel:    row.TriageModel,
		EmbeddingModel: domain.LockedEmbeddingModel,
		AllowedModels:  domain.AllowedTriageModels(),
		UpdatedBy:      row.UpdatedBy,
		UpdatedAt:      row.UpdatedAt,
	}, nil
}

func (r *Repository) UpdateModelSettings(ctx context.Context, model, updatedBy string, updatedAt time.Time) (domain.ModelSettings, error) {
	var row modelSettingsRow
	err := r.db.DB(ctx).Raw(`
		INSERT INTO ai_model_settings (id, triage_model, updated_by, updated_at)
		VALUES (1, ?, ?::uuid, ?)
		ON CONFLICT (id) DO UPDATE
		SET triage_model = EXCLUDED.triage_model,
		    updated_by = EXCLUDED.updated_by,
		    updated_at = EXCLUDED.updated_at
		RETURNING triage_model, updated_by::text, updated_at
	`, model, updatedBy, updatedAt).Take(&row).Error
	if err != nil {
		return domain.ModelSettings{}, err
	}
	return domain.ModelSettings{
		TriageModel:    row.TriageModel,
		EmbeddingModel: domain.LockedEmbeddingModel,
		AllowedModels:  domain.AllowedTriageModels(),
		UpdatedBy:      row.UpdatedBy,
		UpdatedAt:      row.UpdatedAt,
	}, nil
}
