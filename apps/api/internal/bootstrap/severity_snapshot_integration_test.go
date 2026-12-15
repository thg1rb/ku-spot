package bootstrap

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

func TestSeveritySnapshotMigrationBackfillPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	const previousVersion = "20261205084759"
	requireGoose := func(args ...string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, "go", append([]string{
			"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations",
		}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("goose %v: %v\n%s", args, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
		}
	}

	requireGoose("down-to", previousVersion)
	seedLegacySeverityRows(t, db)
	for _, phase := range []string{"upgrade", "round-trip"} {
		requireGoose("up")
		t.Run(phase, func(t *testing.T) {
			assertBackfilledSeverity(t, db)
			assertBackfilledReevaluationSeverity(t, db)
			assertLegacyCampusBackfill(t, db)
		})
		if phase == "upgrade" {
			requireGoose("down")
		}
	}
}

func assertLegacyCampusBackfill(t *testing.T, db *database.Connection) {
	t.Helper()
	var result struct {
		Campuses, OtherRecords, ReviewerMemberships int
	}
	err := db.DB(t.Context()).Raw(`
		WITH bangkhen AS (SELECT id FROM campuses WHERE code = 'BKN')
		SELECT
		  (SELECT count(*) FROM campuses) AS campuses,
		  (SELECT count(*) FROM (
		    SELECT campus_id FROM campus_locations UNION ALL SELECT campus_id FROM departments
		    UNION ALL SELECT campus_id FROM reports UNION ALL SELECT campus_id FROM tickets
		  ) AS scoped WHERE campus_id IS DISTINCT FROM (SELECT id FROM bangkhen)) AS other_records,
		  (SELECT count(*) FROM reviewer_campuses rc JOIN users u ON u.id = rc.user_id
		   WHERE u.username = 'legacy_reviewer' AND rc.campus_id = (SELECT id FROM bangkhen)) AS reviewer_memberships
	`).Scan(&result).Error
	if err != nil || result.Campuses != 4 || result.OtherRecords != 0 || result.ReviewerMemberships != 1 {
		t.Fatalf("campus backfill = %+v, error = %v", result, err)
	}
}

func seedLegacySeverityRows(t *testing.T, db *database.Connection) {
	t.Helper()
	ctx := t.Context()
	exec := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	reviewerID, reporterID := uuid.NewString(), uuid.NewString()
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec(`
			INSERT INTO users (id, auth_provider, provider_subject_id, username, real_name, email)
			VALUES (?, 'GOOGLE', 'legacy-reviewer', 'legacy_reviewer', 'Test Reviewer', 'reviewer@ku.th'),
			       (?, 'GOOGLE', 'legacy-reporter', 'legacy_reporter', 'Test Reporter', 'reporter@ku.th')
		`, reviewerID, reporterID).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec(
			"INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER'), (?, 'REPORTER')",
			reviewerID, reporterID,
		).Error
	}); err != nil {
		t.Fatalf("seed legacy users and roles: %v", err)
	}
	exec(`
		WITH inserted_tickets AS (
			INSERT INTO tickets (ticket_number, title, summary, category_id, severity, location_name,
				lat, lng, confirmed_by, status, resolved_at)
			SELECT number, 'Legacy ticket', 'Legacy summary', (SELECT id FROM categories ORDER BY id LIMIT 1),
				severity, 'Gate', 13.85, 100.56, ?, status,
				CASE WHEN status = 'RESOLVED' THEN '2026-12-01T12:00:00Z'::timestamptz END
			FROM (VALUES ('TKT-2026-00001', 'LOW', 'CONFIRMED'),
			             ('TKT-2026-00002', 'MEDIUM', 'CONFIRMED'),
			             ('TKT-2026-00003', 'HIGH', 'CONFIRMED'),
			             ('TKT-2026-00004', 'CRITICAL', 'RESOLVED')) AS fixtures(number, severity, status)
			RETURNING id, ticket_number
		)
		INSERT INTO reports (report_number, reporter_id, status, title, description, location_name,
			lat, lng, submitted_at, ticket_id, reviewed_by, reviewed_at)
		SELECT replace(ticket_number, 'TKT-', 'RPT-'), ?, 'CONFIRMED', 'Legacy report', 'Legacy description',
			'Gate', 13.85, 100.56, now(), id, ?, now()
		FROM inserted_tickets
	`, reviewerID, reporterID, reviewerID)
	exec(`
		INSERT INTO ticket_ai_reevaluations (ticket_id, triggered_by_report_id, ticket_revision,
			status, suggested_severity, error_message)
		SELECT r.ticket_id, r.id, f.revision, f.status, f.severity, f.error_message
		FROM (VALUES (1, 'RPT-2026-00001', 'COMPLETED', 'LOW', NULL),
		             (2, 'RPT-2026-00002', 'COMPLETED', 'MEDIUM', NULL),
		             (3, 'RPT-2026-00003', 'COMPLETED', 'HIGH', NULL),
		             (4, 'RPT-2026-00004', 'COMPLETED', 'CRITICAL', NULL),
		             (5, 'RPT-2026-00001', 'COMPLETED', NULL, NULL),
		             (6, 'RPT-2026-00001', 'PENDING', NULL, NULL),
		             (7, 'RPT-2026-00001', 'FAILED', NULL, 'timeout')) AS f(revision, report_number, status, severity, error_message)
		JOIN reports AS r USING (report_number)
	`)
}

func assertBackfilledSeverity(t *testing.T, db *database.Connection) {
	t.Helper()
	for score, level := range []ticket.Severity{"LOW", "MEDIUM", "HIGH", "CRITICAL"} {
		number := fmt.Sprintf("TKT-2026-%05d", score+1)
		var got ticket.SeverityAssessment
		var snapshot []byte
		var status ticket.TicketStatus
		var resolvedAt sql.NullTime
		f := &got.Factors
		err := db.DB(t.Context()).Raw(`
			SELECT severity, safety_risk, operational_impact, affected_scope, urgency,
				risk_score, safety_override_triggered, severity_policy_snapshot, status, resolved_at
			FROM tickets WHERE ticket_number = ?
		`, number).Row().Scan(&got.Level, &f.SafetyRisk, &f.OperationalImpact, &f.AffectedScope, &f.Urgency,
			&got.RiskScore, &got.SafetyOverrideTriggered, &snapshot, &status, &resolvedAt)
		if err != nil {
			t.Fatalf("read %s ticket: %v", level, err)
		}
		if err := json.Unmarshal(snapshot, &got.Policy); err != nil {
			t.Fatalf("decode %s policy snapshot: %v", level, err)
		}
		wantFactors := ticket.SeverityFactors{SafetyRisk: score, OperationalImpact: score, AffectedScope: score, Urgency: score}
		wantPolicy := ticket.DefaultSeverityPolicy()
		wantPolicy.DepartmentMinConfidence = 0
		wantPolicy.MaxRecommendedDepartments = 0
		want := ticket.SeverityAssessment{
			Level: level, Policy: wantPolicy,
			SeverityDetails: ticket.SeverityDetails{
				Factors: wantFactors, RiskScore: float64(score), SafetyOverrideTriggered: level == "CRITICAL",
			},
		}
		if got != want {
			t.Errorf("%s ticket assessment = %+v, want %+v", level, got, want)
		}
		computed, err := ticket.ComputeSeverity(got.Factors, got.Policy)
		if err != nil || computed != got {
			t.Errorf("%s ticket assessment %+v recomputed as %+v, err=%v", level, got, computed, err)
		}
		if level == "CRITICAL" && (status != ticket.Resolved || !resolvedAt.Valid ||
			!resolvedAt.Time.Equal(time.Date(2026, time.December, 1, 12, 0, 0, 0, time.UTC))) {
			t.Errorf("resolved ticket status or timestamp changed: %s, %+v", status, resolvedAt)
		}
	}
}

func assertBackfilledReevaluationSeverity(t *testing.T, db *database.Connection) {
	t.Helper()
	for i, want := range []struct {
		status, severity, errorMessage string
		score                          int
	}{
		{status: "COMPLETED", severity: "LOW"},
		{status: "COMPLETED", severity: "MEDIUM", score: 1},
		{status: "COMPLETED", severity: "HIGH", score: 2},
		{status: "COMPLETED", severity: "CRITICAL", score: 3},
		{status: "COMPLETED"},
		{status: "PENDING"},
		{status: "FAILED", errorMessage: "timeout"},
	} {
		var status, severity, errorMessage string
		var factors [4]sql.Null[int]
		var riskScore sql.NullFloat64
		var override sql.NullBool
		err := db.DB(t.Context()).Raw(`
			SELECT status, COALESCE(suggested_severity, ''), COALESCE(error_message, ''),
				suggested_safety_risk, suggested_operational_impact, suggested_affected_scope, suggested_urgency,
				suggested_risk_score, suggested_safety_override_triggered
			FROM ticket_ai_reevaluations WHERE ticket_revision = ?
		`, i+1).Row().Scan(&status, &severity, &errorMessage, &factors[0], &factors[1], &factors[2], &factors[3],
			&riskScore, &override)
		if err != nil {
			t.Fatalf("read run %d: %v", i+1, err)
		}
		if status != want.status || severity != want.severity || errorMessage != want.errorMessage {
			t.Errorf("run %d stored status, severity and error = %q, %q, %q, want %+v",
				i+1, status, severity, errorMessage, want)
		}
		completed := want.status == "COMPLETED"
		wantFactor := sql.Null[int]{V: want.score, Valid: completed}
		if factors != [4]sql.Null[int]{wantFactor, wantFactor, wantFactor, wantFactor} {
			t.Errorf("run %d factors = %+v, want %+v for each factor", i+1, factors, wantFactor)
		}
		wantRiskScore := sql.NullFloat64{Float64: float64(want.score), Valid: completed}
		wantOverride := sql.NullBool{Bool: want.severity == "CRITICAL", Valid: completed}
		if riskScore != wantRiskScore || override != wantOverride {
			t.Errorf("run %d risk score and override = %+v, %+v, want %+v, %+v",
				i+1, riskScore, override, wantRiskScore, wantOverride)
		}
	}
}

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
		return db.DB(tx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER'), (?, 'REPORTER') RETURNING user_id, role) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM inserted WHERE role = 'REVIEWER' ON CONFLICT DO NOTHING", reviewerID, reviewerID).Error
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
