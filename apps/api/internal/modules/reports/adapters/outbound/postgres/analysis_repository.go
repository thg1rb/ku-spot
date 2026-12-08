package postgres

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"gorm.io/gorm"
)

type analysisRow struct {
	ID                    string
	ReportID              string
	ReportVersion         int
	Status                domain.AIAnalysisStatus
	IsOutdated            bool
	SuggestedCategoryID   *string
	CategoryConfidence    *int
	CategoryReason        *string
	AlternativeCategoryID *string
	SuggestedSeverity     *string
	SeverityRationale     *string
	Keywords              []byte
	EmbeddingModel        *string
	EmbeddingDimensions   *int
	EmbeddingTextVersion  *string
	EmbeddingValues       []byte
	RequestID             *string
	ModelVersion          *string
	LatencyMS             *int
	ErrorMessage          *string
	CreatedAt             time.Time
	UpdatedAt             time.Time
}

type severityDetailRow struct {
	AnalysisRunID           string
	RiskScore               float64
	SafetyRisk              int
	OperationalImpact       int
	AffectedScope           int
	Urgency                 int
	SafetyOverrideTriggered bool
	Confidence              float64
}

type recommendedDepartmentRow struct {
	AnalysisRunID string
	DepartmentID  string
	Rank          int
	Confidence    float64
	Reason        string
}

func (r analysisRow) toDomain() (domain.AIAnalysisRun, error) {
	run := domain.AIAnalysisRun{
		ID:                     r.ID,
		ReportID:               r.ReportID,
		ReportVersion:          r.ReportVersion,
		Status:                 r.Status,
		IsOutdated:             r.IsOutdated,
		SuggestedCategoryID:    r.SuggestedCategoryID,
		CategoryConfidence:     r.CategoryConfidence,
		CategoryReason:         r.CategoryReason,
		AlternativeCategoryID:  r.AlternativeCategoryID,
		SuggestedSeverity:      r.SuggestedSeverity,
		SeverityRationale:      r.SeverityRationale,
		RecommendedDepartments: []domain.RecommendedDepartment{},
		Keywords:               []string{},
		SimilarCandidates:      []domain.SimilarCandidate{},
		RequestID:              r.RequestID,
		ModelVersion:           r.ModelVersion,
		LatencyMS:              r.LatencyMS,
		ErrorMessage:           r.ErrorMessage,
		CreatedAt:              r.CreatedAt,
		UpdatedAt:              r.UpdatedAt,
	}
	if len(r.Keywords) > 0 && string(r.Keywords) != "null" {
		if err := json.Unmarshal(r.Keywords, &run.Keywords); err != nil {
			return domain.AIAnalysisRun{}, err
		}
	}
	if r.EmbeddingModel != nil && r.EmbeddingDimensions != nil && r.EmbeddingTextVersion != nil &&
		len(r.EmbeddingValues) > 0 && string(r.EmbeddingValues) != "null" {
		embedding := domain.Embedding{
			Model:       *r.EmbeddingModel,
			Dimensions:  *r.EmbeddingDimensions,
			TextVersion: *r.EmbeddingTextVersion,
		}
		if err := json.Unmarshal(r.EmbeddingValues, &embedding.Values); err == nil && embedding.Valid() {
			run.Embedding = &embedding
		}
	}
	return run, nil
}

func (r *Repository) CreatePending(ctx context.Context, run domain.AIAnalysisRun) error {
	return r.db.DB(ctx).Table("ai_analysis_runs").Create(map[string]any{
		"id":             run.ID,
		"report_id":      run.ReportID,
		"report_version": run.ReportVersion,
		"status":         domain.AIPending,
		"is_outdated":    false,
		"created_at":     run.CreatedAt,
		"updated_at":     run.UpdatedAt,
	}).Error
}

func (r *Repository) MarkOutdated(ctx context.Context, reportID string) error {
	return r.db.DB(ctx).Exec(
		`UPDATE ai_analysis_runs SET is_outdated = true, updated_at = now() WHERE report_id = ? AND NOT is_outdated`,
		reportID,
	).Error
}

func (r *Repository) Complete(ctx context.Context, run domain.AIAnalysisRun) (bool, error) {
	keywords, err := json.Marshal(nonNilSlice(run.Keywords))
	if err != nil {
		return false, err
	}
	var embModel, embTextVersion *string
	var embDims *int
	var embValues any
	if run.Embedding != nil {
		embModel = &run.Embedding.Model
		embDims = &run.Embedding.Dimensions
		embTextVersion = &run.Embedding.TextVersion
		embValues = gorm.Expr("?::double precision[]", database.FormatFloat64Array(run.Embedding.Values))
	}
	updated := false
	err = r.db.WithTx(ctx, func(tx context.Context) error {
		db := r.db.DB(tx)
		res := db.Table("ai_analysis_runs").Where("id = ? AND status = ?", run.ID, domain.AIPending).Updates(map[string]any{
			"status":                  domain.AICompleted,
			"suggested_category_id":   run.SuggestedCategoryID,
			"category_confidence":     run.CategoryConfidence,
			"category_reason":         run.CategoryReason,
			"alternative_category_id": run.AlternativeCategoryID,
			"suggested_severity":      run.SuggestedSeverity,
			"severity_rationale":      run.SeverityRationale,
			"keywords":                gorm.Expr("ARRAY(SELECT jsonb_array_elements_text(?::jsonb))", string(keywords)),
			"embedding_model":         embModel,
			"embedding_dimensions":    embDims,
			"embedding_text_version":  embTextVersion,
			"embedding_values":        embValues,
			"request_id":              run.RequestID,
			"model_version":           run.ModelVersion,
			"latency_ms":              run.LatencyMS,
			"error_message":           nil,
			"updated_at":              run.UpdatedAt,
		})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return nil
		}
		updated = true

		if err := replaceRunSeverity(db, run); err != nil {
			return err
		}
		return replaceRunDepartments(db, run)
	})
	return updated, err
}

func (r *Repository) Fail(ctx context.Context, runID, errMsg string, updatedAt time.Time) (bool, error) {
	clean := strings.TrimSpace(errMsg)
	if clean == "" {
		clean = "AI analysis failed"
	}
	res := r.db.DB(ctx).Table("ai_analysis_runs").Where("id = ? AND status = ?", runID, domain.AIPending).Updates(map[string]any{
		"status":        domain.AIFailed,
		"error_message": clean,
		"updated_at":    updatedAt,
	})
	return res.RowsAffected > 0, res.Error
}

func (r *Repository) FailStalePending(ctx context.Context, cutoff time.Time, errMsg string, updatedAt time.Time) (int64, error) {
	clean := strings.TrimSpace(errMsg)
	if clean == "" {
		clean = "AI analysis timed out"
	}
	res := r.db.DB(ctx).Table("ai_analysis_runs").
		Where("status = ? AND created_at <= ?", domain.AIPending, cutoff).
		Updates(map[string]any{
			"status":        domain.AIFailed,
			"error_message": clean,
			"updated_at":    updatedAt,
		})
	return res.RowsAffected, res.Error
}

func (r *Repository) LatestByReportIDs(ctx context.Context, reportIDs []string, includeEmbedding bool) (map[string]domain.AIAnalysisRun, error) {
	result := make(map[string]domain.AIAnalysisRun, len(reportIDs))
	if len(reportIDs) == 0 {
		return result, nil
	}
	db := r.db.DB(ctx)
	embeddingExpr := "NULL::json AS embedding_values"
	if includeEmbedding {
		embeddingExpr = "to_json(embedding_values) AS embedding_values"
	}
	var rows []analysisRow
	err := db.Raw(`
		SELECT DISTINCT ON (report_id)
			id, report_id, report_version, status, is_outdated,
			suggested_category_id, category_confidence, category_reason,
			alternative_category_id, suggested_severity, severity_rationale,
			to_json(keywords) AS keywords, embedding_model, embedding_dimensions, embedding_text_version,
			`+embeddingExpr+`,
			request_id, model_version, latency_ms, error_message, created_at, updated_at
		FROM ai_analysis_runs
		WHERE report_id IN ?
		ORDER BY report_id, report_version DESC, created_at DESC, id DESC`, reportIDs).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return result, nil
	}

	completedRunIDs := make([]string, 0, len(rows))
	reportByRunID := make(map[string]string, len(rows))
	for _, row := range rows {
		run, err := row.toDomain()
		if err != nil {
			return nil, err
		}
		result[row.ReportID] = run
		if row.Status == domain.AICompleted {
			completedRunIDs = append(completedRunIDs, row.ID)
			reportByRunID[row.ID] = row.ReportID
		}
	}
	if len(completedRunIDs) == 0 {
		return result, nil
	}

	var sevRows []severityDetailRow
	if err := db.Raw(`
		SELECT analysis_run_id, risk_score, safety_risk, operational_impact, affected_scope,
			urgency, safety_override_triggered, confidence
		FROM ai_analysis_severity_details
		WHERE analysis_run_id IN ?`, completedRunIDs).Scan(&sevRows).Error; err != nil {
		return nil, err
	}
	for _, sev := range sevRows {
		reportID := reportByRunID[sev.AnalysisRunID]
		run := result[reportID]
		run.SeverityDetails = &domain.SeverityDetails{
			RiskScore: sev.RiskScore,
			Factors: domain.SeverityFactors{
				SafetyRisk:        sev.SafetyRisk,
				OperationalImpact: sev.OperationalImpact,
				AffectedScope:     sev.AffectedScope,
				Urgency:           sev.Urgency,
			},
			SafetyOverrideTriggered: sev.SafetyOverrideTriggered,
			Confidence:              sev.Confidence,
		}
		result[reportID] = run
	}

	var deptRows []recommendedDepartmentRow
	if err := db.Raw(`
		SELECT analysis_run_id, department_id, rank, confidence, reason
		FROM ai_analysis_recommended_departments
		WHERE analysis_run_id IN ?
		ORDER BY analysis_run_id, rank ASC`, completedRunIDs).Scan(&deptRows).Error; err != nil {
		return nil, err
	}
	for _, dept := range deptRows {
		reportID := reportByRunID[dept.AnalysisRunID]
		run := result[reportID]
		run.RecommendedDepartments = append(run.RecommendedDepartments, domain.RecommendedDepartment{
			DepartmentID: dept.DepartmentID,
			Confidence:   dept.Confidence,
			Reason:       dept.Reason,
		})
		result[reportID] = run
	}
	return result, nil
}

func nonNilSlice[T any](items []T) []T {
	if items == nil {
		return []T{}
	}
	return items
}

func replaceRunSeverity(db *gorm.DB, run domain.AIAnalysisRun) error {
	if err := db.Exec(`DELETE FROM ai_analysis_severity_details WHERE analysis_run_id = ?`, run.ID).Error; err != nil {
		return err
	}
	if run.SeverityDetails != nil {
		if err := db.Table("ai_analysis_severity_details").Create(map[string]any{
			"analysis_run_id":           run.ID,
			"risk_score":                run.SeverityDetails.RiskScore,
			"safety_risk":               run.SeverityDetails.Factors.SafetyRisk,
			"operational_impact":        run.SeverityDetails.Factors.OperationalImpact,
			"affected_scope":            run.SeverityDetails.Factors.AffectedScope,
			"urgency":                   run.SeverityDetails.Factors.Urgency,
			"safety_override_triggered": run.SeverityDetails.SafetyOverrideTriggered,
			"confidence":                run.SeverityDetails.Confidence,
		}).Error; err != nil {
			return err
		}
	}

	return nil
}

func replaceRunDepartments(db *gorm.DB, run domain.AIAnalysisRun) error {
	if err := db.Exec(`DELETE FROM ai_analysis_recommended_departments WHERE analysis_run_id = ?`, run.ID).Error; err != nil {
		return err
	}
	if len(run.RecommendedDepartments) > 0 {
		deptRows := make([]map[string]any, 0, len(run.RecommendedDepartments))
		for idx, rec := range run.RecommendedDepartments {
			deptRows = append(deptRows, map[string]any{
				"analysis_run_id": run.ID,
				"department_id":   rec.DepartmentID,
				"rank":            idx + 1,
				"confidence":      rec.Confidence,
				"reason":          rec.Reason,
			})
		}
		if err := db.Table("ai_analysis_recommended_departments").Create(deptRows).Error; err != nil {
			return err
		}
	}
	return nil
}
