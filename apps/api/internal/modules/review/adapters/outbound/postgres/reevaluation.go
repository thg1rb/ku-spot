package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"gorm.io/gorm"
)

type reevalRow struct {
	SuggestedRiskScore                                                                        float64
	SuggestedSafetyRisk, SuggestedOperationalImpact, SuggestedAffectedScope, SuggestedUrgency int
	SuggestedSafetyOverrideTriggered                                                          bool
	ID                                                                                        string
	TicketID                                                                                  string
	TriggeredByReportID                                                                       string
	TicketRevision                                                                            int
	Status                                                                                    report.AIAnalysisStatus
	IsOutdated                                                                                bool
	SuggestedTitle                                                                            *string
	SuggestedSummary                                                                          *string
	SuggestedSeverity                                                                         *ticket.Severity
	RecommendedDepartmentIDs                                                                  []byte
	Rationale                                                                                 *string
	ModelVersion                                                                              *string
	ErrorMessage                                                                              *string
	IsReviewed                                                                                bool
	CreatedAt                                                                                 time.Time
}

func toReevaluation(row reevalRow) (app.TicketAIReevaluation, error) {
	var deptIDs []string
	if len(row.RecommendedDepartmentIDs) > 0 && string(row.RecommendedDepartmentIDs) != "null" {
		if err := json.Unmarshal(row.RecommendedDepartmentIDs, &deptIDs); err != nil {
			return app.TicketAIReevaluation{}, err
		}
	}
	if deptIDs == nil {
		deptIDs = []string{}
	}
	var severityDetails *ticket.SeverityDetails
	if row.Status == report.AICompleted {
		severityDetails = &ticket.SeverityDetails{
			RiskScore: row.SuggestedRiskScore,
			Factors: ticket.SeverityFactors{
				SafetyRisk: row.SuggestedSafetyRisk, OperationalImpact: row.SuggestedOperationalImpact,
				AffectedScope: row.SuggestedAffectedScope, Urgency: row.SuggestedUrgency,
			},
			SafetyOverrideTriggered: row.SuggestedSafetyOverrideTriggered,
		}
	}
	return app.TicketAIReevaluation{
		SeverityDetails: severityDetails, ID: row.ID,
		TicketID:                 row.TicketID,
		TriggeredByReportID:      row.TriggeredByReportID,
		TicketRevision:           row.TicketRevision,
		Status:                   row.Status,
		IsOutdated:               row.IsOutdated,
		SuggestedTitle:           row.SuggestedTitle,
		SuggestedSummary:         row.SuggestedSummary,
		SuggestedSeverity:        row.SuggestedSeverity,
		RecommendedDepartmentIDs: deptIDs,
		Rationale:                row.Rationale,
		ModelVersion:             row.ModelVersion,
		ErrorMessage:             row.ErrorMessage,
		IsReviewed:               row.IsReviewed,
		CreatedAt:                row.CreatedAt.UTC(),
	}, nil
}

func (r *Repository) OutdateTicketReevaluations(ctx context.Context, ticketIDs ...string) error {
	if len(ticketIDs) == 0 {
		return nil
	}
	return r.db.DB(ctx).Exec(`
		UPDATE ticket_ai_reevaluations
		SET is_outdated = true
		WHERE ticket_id IN ? AND NOT is_reviewed AND NOT is_outdated
	`, ticketIDs).Error
}

func (r *Repository) CreatePendingReevaluation(ctx context.Context, run app.TicketAIReevaluation) error {
	if err := r.OutdateTicketReevaluations(ctx, run.TicketID); err != nil {
		return err
	}
	return r.db.DB(ctx).Exec(`
		INSERT INTO ticket_ai_reevaluations (
			id, ticket_id, triggered_by_report_id, ticket_revision, status, is_outdated,
			recommended_department_ids, is_reviewed, created_at
		) VALUES (?, ?, ?, ?, 'PENDING', false, '[]'::jsonb, false, ?)
	`, run.ID, run.TicketID, run.TriggeredByReportID, run.TicketRevision, run.CreatedAt).Error
}

func (r *Repository) LatestConfirmedReportID(ctx context.Context, ticketID string) (string, error) {
	var reportID string
	err := r.db.DB(ctx).Table("reports").
		Select("id").
		Where("ticket_id = ? AND status = 'CONFIRMED'", ticketID).
		Order("submitted_at DESC, id DESC").
		Limit(1).
		Take(&reportID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", report.ErrNotFound
	}
	return reportID, err
}

func (r *Repository) LoadReevaluationInput(ctx context.Context, ticketID string, revision int) (app.ReevaluationInput, bool, error) {
	var tRow struct {
		ID, Title, Summary, CategoryName, CampusID, CampusName string
		LocationName                                           *string
		Status                                                 ticket.TicketStatus
		Severity                                               ticket.Severity
		ReevaluationRevision                                   int
	}
	err := r.db.DB(ctx).Table("tickets t").
		Select("t.id,t.campus_id,campus.name_th AS campus_name, t.title, t.summary, t.location_name, t.status, t.severity, t.reevaluation_revision, c.name AS category_name").
		Joins("JOIN categories c ON c.id = t.category_id").
		Joins("JOIN campuses campus ON campus.id = t.campus_id").
		Where("t.id = ?", ticketID).
		Take(&tRow).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return app.ReevaluationInput{}, false, nil
	}
	if err != nil {
		return app.ReevaluationInput{}, false, err
	}
	if !ticket.IsActive(tRow.Status) || tRow.ReevaluationRevision != revision {
		return app.ReevaluationInput{}, false, nil
	}

	var assignedIDs []string
	if err := r.db.DB(ctx).Table("ticket_department_assignments").
		Where("ticket_id = ?", ticketID).
		Pluck("department_id", &assignedIDs).Error; err != nil {
		return app.ReevaluationInput{}, false, err
	}

	var reports []app.ReevaluationReportInput
	if err := r.db.DB(ctx).Table("reports").
		Select("id AS report_id, COALESCE(NULLIF(btrim(ai_generated_title), ''), title) AS title, description, location_name").
		Where("ticket_id = ? AND status = 'CONFIRMED'", ticketID).
		Order("submitted_at ASC, id ASC").
		Limit(50).
		Scan(&reports).Error; err != nil {
		return app.ReevaluationInput{}, false, err
	}

	var activeDepts []app.ReevaluationDepartment
	if err := r.db.DB(ctx).Table("departments").
		Select("id, name, responsibility_scope").
		Where("is_active = true AND campus_id = ?", tRow.CampusID).
		Order("LOWER(name), id").
		Limit(50).
		Scan(&activeDepts).Error; err != nil {
		return app.ReevaluationInput{}, false, err
	}

	catName := tRow.CategoryName
	return app.ReevaluationInput{
		TicketID: tRow.ID, CampusName: tRow.CampusName,
		TicketTitle:           tRow.Title,
		TicketSummary:         tRow.Summary,
		TicketSeverity:        tRow.Severity,
		LocationName:          tRow.LocationName,
		CategoryName:          &catName,
		AssignedDepartmentIDs: assignedIDs,
		Reports:               reports,
		ActiveDepartments:     activeDepts,
	}, true, nil
}

func (r *Repository) CompleteReevaluation(ctx context.Context, reevalID string, out app.ReevaluationOutput) (bool, error) {
	deptJSON, err := json.Marshal(out.RecommendedDepartmentIDs)
	if err != nil {
		return false, err
	}
	tx := r.db.DB(ctx).Exec(`
		UPDATE ticket_ai_reevaluations
		SET status = 'COMPLETED',
			suggested_title = ?,
			suggested_summary = ?,
			suggested_severity = ?,
			suggested_risk_score = ?,
			suggested_safety_risk = ?, suggested_operational_impact = ?,
			suggested_affected_scope = ?, suggested_urgency = ?,
			suggested_safety_override_triggered = ?,
			recommended_department_ids = ?::jsonb,
			rationale = ?,
			model_version = ?,
			error_message = NULL
		WHERE id = ? AND status = 'PENDING' AND NOT is_outdated AND NOT is_reviewed
	`,
		out.SuggestedTitle,
		out.SuggestedSummary,
		string(out.SuggestedSeverity),
		out.SeverityDetails.RiskScore,
		out.SeverityDetails.Factors.SafetyRisk, out.SeverityDetails.Factors.OperationalImpact,
		out.SeverityDetails.Factors.AffectedScope, out.SeverityDetails.Factors.Urgency,
		out.SeverityDetails.SafetyOverrideTriggered,
		string(deptJSON),
		out.Rationale,
		out.ModelVersion,
		reevalID,
	)
	return tx.RowsAffected > 0, tx.Error
}

func (r *Repository) FailReevaluation(ctx context.Context, reevalID, errMsg string) (bool, error) {
	if strings.TrimSpace(errMsg) == "" {
		errMsg = "AI ticket re-evaluation failed."
	}
	tx := r.db.DB(ctx).Exec(`
		UPDATE ticket_ai_reevaluations
		SET status = 'FAILED', error_message = ?
		WHERE id = ? AND status = 'PENDING' AND NOT is_outdated AND NOT is_reviewed
	`, errMsg, reevalID)
	return tx.RowsAffected > 0, tx.Error
}

func (r *Repository) FailStaleReevaluations(ctx context.Context, cutoff time.Time, errMsg string) (int64, error) {
	tx := r.db.DB(ctx).Exec(`
		UPDATE ticket_ai_reevaluations
		SET status = 'FAILED', error_message = ?
		WHERE status = 'PENDING' AND NOT is_outdated AND NOT is_reviewed AND created_at < ?
	`, errMsg, cutoff)
	return tx.RowsAffected, tx.Error
}

func (r *Repository) LockReevaluation(ctx context.Context, ticketID, reevalID string) (app.TicketAIReevaluation, error) {
	var row reevalRow
	err := r.db.DB(ctx).Raw(`
		SELECT id, ticket_id, triggered_by_report_id, ticket_revision, status, is_outdated,
		       suggested_title, suggested_summary, suggested_severity,
		       suggested_risk_score, suggested_safety_risk, suggested_operational_impact,
		       suggested_affected_scope, suggested_urgency, suggested_safety_override_triggered,
		       recommended_department_ids, rationale, model_version, error_message,
		       is_reviewed, created_at
		FROM ticket_ai_reevaluations
		WHERE id = ? AND ticket_id = ?
		FOR UPDATE
	`, reevalID, ticketID).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return app.TicketAIReevaluation{}, ticket.ErrNotFound
	}
	if err != nil {
		return app.TicketAIReevaluation{}, err
	}
	return toReevaluation(row)
}

func (r *Repository) MarkReevaluationReviewed(ctx context.Context, reevalID, actorID string, reviewedAt time.Time) error {
	return r.db.DB(ctx).Exec(`
		UPDATE ticket_ai_reevaluations
		SET is_reviewed = true, reviewed_by = ?, reviewed_at = ?
		WHERE id = ?
	`, actorID, reviewedAt, reevalID).Error
}

func (r *Repository) pendingReevaluations(ctx context.Context, ticketIDs []string) (map[string]*app.TicketAIReevaluation, error) {
	out := make(map[string]*app.TicketAIReevaluation, len(ticketIDs))
	if len(ticketIDs) == 0 {
		return out, nil
	}
	var rows []reevalRow
	err := r.db.DB(ctx).Raw(`
		SELECT DISTINCT ON (tar.ticket_id)
			tar.id, tar.ticket_id, tar.triggered_by_report_id, tar.ticket_revision, tar.status, tar.is_outdated,
			tar.suggested_title, tar.suggested_summary, tar.suggested_severity,
			tar.suggested_risk_score, tar.suggested_safety_risk, tar.suggested_operational_impact,
			tar.suggested_affected_scope, tar.suggested_urgency, tar.suggested_safety_override_triggered,
			tar.recommended_department_ids, tar.rationale, tar.model_version, tar.error_message,
			tar.is_reviewed, tar.created_at
		FROM ticket_ai_reevaluations tar
		JOIN tickets t ON t.id = tar.ticket_id
		WHERE tar.ticket_id IN ?
			AND t.status IN ('CONFIRMED', 'IN_PROGRESS', 'WAITING_INFORMATION')
			AND NOT tar.is_outdated
			AND NOT tar.is_reviewed
			AND tar.ticket_revision = t.reevaluation_revision
		ORDER BY tar.ticket_id, tar.ticket_revision DESC, tar.created_at DESC, tar.id DESC
	`, ticketIDs).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		item, err := toReevaluation(row)
		if err != nil {
			return nil, err
		}
		out[row.TicketID] = &item
	}
	return out, nil
}
