package bootstrap

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestSeveritySnapshotConstraintsPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	reviewerID, reportID, runID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec(`
			INSERT INTO users (id, auth_provider, provider_subject_id, username, real_name, email)
			VALUES (?, 'GOOGLE', 'severity-reviewer', 'severity_reviewer', 'Test Reviewer', 'severity@ku.th')
		`, reviewerID).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER'), (?, 'REPORTER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", reviewerID, reviewerID).Error
	}); err != nil {
		t.Fatal(err)
	}
	var categoryID string
	if err := db.DB(ctx).Table("categories").Limit(1).Pluck("id", &categoryID).Error; err != nil || categoryID == "" {
		t.Fatalf("severity fixture category: %q, %v", categoryID, err)
	}
	ticketID := seedMetadataTicket(ctx, t, db, "TKT-2026-00001", "CONFIRMED", categoryID, reviewerID, time.Now())
	exec := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	exec(`
		INSERT INTO reports (id, report_number, reporter_id, status, title, description, location_name, lat, lng, submitted_at)
		VALUES (?, 'RPT-2026-00001', ?, 'PENDING_REVIEW', 'Lamp', 'Lamp is off', 'Gate', 13.85, 100.56, now())
	`, reportID, reviewerID)
	exec("INSERT INTO ticket_ai_reevaluations (id, ticket_id, triggered_by_report_id, ticket_revision) VALUES (?, ?, ?, 1)",
		runID, ticketID, reportID)
	for _, invalid := range []struct {
		query, id, code string
	}{
		{"UPDATE tickets SET safety_risk = NULL WHERE id = ?", ticketID, "23502"},
		{"UPDATE tickets SET operational_impact = 4 WHERE id = ?", ticketID, "23514"},
		{"UPDATE tickets SET risk_score = 3.5 WHERE id = ?", ticketID, "23514"},
		{"UPDATE tickets SET severity_policy_snapshot = NULL WHERE id = ?", ticketID, "23502"},
		{"UPDATE ticket_ai_reevaluations SET status = 'COMPLETED' WHERE id = ?", runID, "23514"},
		{"UPDATE ticket_ai_reevaluations SET suggested_safety_risk = 0 WHERE id = ?", runID, "23514"},
		{"UPDATE ticket_ai_reevaluations SET status = 'FAILED', error_message = 'Test', suggested_risk_score = 0 WHERE id = ?", runID, "23514"},
	} {
		err := db.DB(ctx).Exec(invalid.query, invalid.id).Error
		var constraint *pgconn.PgError
		if !errors.As(err, &constraint) || constraint.Code != invalid.code {
			t.Errorf("expected SQLSTATE %s for %s, got %v", invalid.code, invalid.query, err)
		}
	}
	exec(`
		UPDATE ticket_ai_reevaluations SET status = 'COMPLETED', suggested_severity = 'LOW',
			suggested_safety_risk = 0, suggested_operational_impact = 0, suggested_affected_scope = 0,
			suggested_urgency = 0, suggested_risk_score = 0, suggested_safety_override_triggered = false
		WHERE id = ?
	`, runID)
}
