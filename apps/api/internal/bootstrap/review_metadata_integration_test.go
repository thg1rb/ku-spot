package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type metadataFields struct {
	Title      string `json:"title"`
	Summary    string `json:"summary"`
	CategoryID string `json:"categoryId"`
	Severity   string `json:"severity"`
}

func seedMetadataTicket(ctx context.Context, t *testing.T, db *database.Connection, number, status, categoryID, reviewerID string, at time.Time) string {
	t.Helper()
	id := uuid.NewString()
	var resolvedAt *time.Time
	if status == "RESOLVED" {
		resolvedAt = &at
	}
	if err := db.DB(ctx).Exec(`
		INSERT INTO tickets (id, ticket_number, title, summary, status, category_id, severity, location_name,
		                    lat, lng, confirmed_by, confirmed_at, resolved_at, reevaluation_revision, updated_at,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
		VALUES (?, ?, 'Original title', 'Original summary', ?, ?, 'LOW', 'Gate', 13.85, 100.56, ?, ?, ?, 2, ?,0,0,0,0,0,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}')
	`, id, number, status, categoryID, reviewerID, at, resolvedAt, at).Error; err != nil {
		t.Fatal(err)
	}
	return id
}

func TestReviewerTicketMetadataPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	now := time.Date(2026, 12, 3, 11, 0, 0, 0, time.UTC)
	beforeUpdate := now.Add(-time.Hour)
	clock := func() time.Time { return now }
	const origin = "http://localhost:3000"
	const workspace = "/api/v1/reviewer/tickets/"
	app := platform.NewServer(nil, nil)
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(
		app,
		db,
		settings,
		provider{accounts: map[string]identity.ExternalIdentity{
			"reviewer": account("reviewer@ku.th", "reviewer"),
			"owner":    account("owner@ku.th", "owner"),
			"reporter": account("reporter@ku.th", "reporter"),
			"admin":    account("admin@ku.th", "admin"),
		}},
		clock,
	)
	objects := storage.NewMemory()
	type embedObservation struct {
		input        tickets.TicketEmbeddingInput
		eventVisible bool
		err          error
	}
	embeddings := make(chan embedObservation, 12)
	analyzer := stubReevalAnalyzer{
		embed: func(hookCtx context.Context, input tickets.TicketEmbeddingInput, _, _ float64) (report.Embedding, error) {
			var count int64
			err := db.DB(hookCtx).Table("public_activity_events").
				Where("ticket_id = ? AND type = 'TICKET_UPDATED'", input.TicketID).Count(&count).Error
			embeddings <- embedObservation{input: input, eventVisible: count == 1, err: err}
			if input.Title == "Embedding unavailable" {
				return report.Embedding{}, errors.New("simulated AI outage")
			}
			return report.Embedding{
				Model: "test-embedding", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0},
			}, nil
		},
	}
	_, _, reviewerService, err := registerReports(app, db, auth, objects, master, audit, nil, analyzer, nil, clock)
	if err != nil {
		t.Fatal(err)
	}
	registerTicketOperations(app, db, auth, objects, audit, nil, clock)

	_, reviewerCookie := login(t, app, "reviewer", "/")
	_, ownerCookie := login(t, app, "owner", "/")
	_, reporterCookie := login(t, app, "reporter", "/")
	_, adminCookie := login(t, app, "admin", "/")
	reviewerID, _ := me(t, app, reviewerCookie)
	ownerID, _ := me(t, app, ownerCookie)
	for _, id := range []string{reviewerID, ownerID} {
		if err := db.DB(ctx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') RETURNING user_id, role) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM inserted WHERE role = 'REVIEWER' ON CONFLICT DO NOTHING", id).Error; err != nil {
			t.Fatal(err)
		}
	}
	runSQL := func(t *testing.T, query string, args ...any) {
		t.Helper()
		if err := db.DB(t.Context()).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	var categories []struct{ ID, Name string }
	if err := db.DB(ctx).Table("categories").Select("id, name").Where("is_active").Order("id").
		Limit(3).Find(&categories).Error; err != nil || len(categories) != 3 {
		t.Fatalf("expected three active test categories, got %d: %v", len(categories), err)
	}
	runSQL(t, "UPDATE categories SET is_active = false WHERE id = ?", categories[2].ID)

	encode := func(t *testing.T, input metadataFields) string {
		t.Helper()
		factors := bootstrapFactorInput(input.Severity)
		body, err := json.Marshal(review.TicketMetadata{
			Title: input.Title, Summary: input.Summary, CategoryID: input.CategoryID, SeverityFactors: factors,
		})
		if err != nil {
			t.Fatal(err)
		}
		return string(body)
	}
	original := metadataFields{Title: "Original title", Summary: "Original summary", CategoryID: categories[0].ID, Severity: "LOW"}
	edited := metadataFields{Title: "แก้ไขไฟส่องสว่าง", Summary: "สรุปรายละเอียดใหม่", CategoryID: categories[1].ID, Severity: "HIGH"}
	type metadataResponse struct {
		metadataFields
		TicketID             string
		TicketNumber         string
		CategoryName         string
		ReevaluationRevision int
		UpdatedAt            time.Time
	}

	for index, status := range []string{"CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION"} {
		t.Run(status, func(t *testing.T) {
			number := fmt.Sprintf("TKT-2026-%05d", index+1)
			ticketID := seedMetadataTicket(ctx, t, db, number, status, original.CategoryID, reviewerID, beforeUpdate)
			reportID := uuid.NewString()
			runSQL(t, `
				INSERT INTO reports (id, report_number, reporter_id, status, title, description, location_name,
				                     lat, lng, submitted_at, ticket_id)
				VALUES (?, ?, ?, 'CONFIRMED', 'Lamp', 'Broken lamp', 'Gate', 13.85, 100.56, ?, ?)
			`, reportID, fmt.Sprintf("RPT-2026-%05d", index+1), ownerID, beforeUpdate, ticketID)
			pendingID, reviewedID := uuid.NewString(), uuid.NewString()
			runSQL(t, `
				INSERT INTO ticket_ai_reevaluations (id, ticket_id, triggered_by_report_id, ticket_revision, is_reviewed)
				VALUES (?, ?, ?, 2, false), (?, ?, ?, 1, true)
			`, pendingID, ticketID, reportID, reviewedID, ticketID, reportID)

			path := workspace + ticketID
			patched := edited
			if status == "WAITING_INFORMATION" {
				patched.Title = "Embedding unavailable"
			}
			withWhitespace := patched
			withWhitespace.Title = "  " + patched.Title + "  "
			withWhitespace.Summary = "  " + patched.Summary + "  "

			noop := send(t, app, "PATCH", path, encode(t, original), reviewerCookie)
			noop.want(t, 200, number)
			gotNoop := reviewJSON[metadataResponse](t, noop)
			if gotNoop.metadataFields != original || gotNoop.ReevaluationRevision != 2 || !gotNoop.UpdatedAt.Equal(beforeUpdate) {
				t.Fatalf("no-op changed existing metadata: %+v", gotNoop)
			}
			if err := reviewerService.Wait(ctx); err != nil {
				t.Fatal(err)
			}
			select {
			case call := <-embeddings:
				t.Fatalf("no-op dispatched an embedding: %+v", call.input)
			default:
			}
			for _, filter := range []struct{ table, where string }{
				{table: "public_activity_events", where: "ticket_id = ? AND type = 'TICKET_UPDATED'"},
				{table: "audit_logs", where: "entity_id = ? AND action = 'UPDATE_TICKET'"},
				{table: "ticket_ai_reevaluations", where: "ticket_id = ? AND is_outdated"},
			} {
				var count int64
				if err := db.DB(ctx).Table(filter.table).Where(filter.where, ticketID).Count(&count).Error; err != nil || count != 0 {
					t.Fatalf("no-op changed %s: count=%d, err=%v", filter.table, count, err)
				}
			}

			saved := send(t, app, "PATCH", path, encode(t, withWhitespace), reviewerCookie)
			saved.want(t, 200, number)
			got := reviewJSON[metadataResponse](t, saved)
			expected := metadataResponse{
				metadataFields: patched, TicketID: ticketID, TicketNumber: number,
				CategoryName: categories[1].Name, ReevaluationRevision: 3, UpdatedAt: now,
			}
			if !reflect.DeepEqual(got, expected) {
				t.Fatalf("metadata response = %+v, want %+v", got, expected)
			}
			if err := reviewerService.Wait(ctx); err != nil {
				t.Fatal(err)
			}
			select {
			case call := <-embeddings:
				if call.input.TicketID != ticketID || call.input.Title != patched.Title ||
					call.input.Summary != patched.Summary || call.input.CategoryName != categories[1].Name ||
					!call.eventVisible || call.err != nil {
					t.Fatalf("embedding did not see committed edit: %+v", call)
				}
			default:
				t.Fatal("edit did not dispatch an embedding")
			}
			var embeddingCount int64
			if err := db.DB(ctx).Table("ticket_embeddings").Where("ticket_id = ?", ticketID).
				Count(&embeddingCount).Error; err != nil || (embeddingCount == 1) != (status != "WAITING_INFORMATION") {
				t.Fatalf("unexpected embedding persistence: count=%d, err=%v", embeddingCount, err)
			}

			detail := send(t, app, "GET", workspace+number, "", reviewerCookie)
			detail.want(t, 200, "TICKET_UPDATED")
			ticket := reviewJSON[review.TicketDetail](t, detail)
			if string(ticket.Status) != status || ticket.Title != patched.Title || ticket.PendingReevaluation != nil ||
				len(ticket.Reports) != 1 || ticket.Reports[0].ID != reportID {
				t.Fatalf("unexpected ticket workspace after edit: %+v", ticket)
			}
			send(t, app, "POST", path+"/reevaluations/"+pendingID+"/apply", `{"action":"dismiss"}`, reviewerCookie).
				want(t, 409, "STALE_REEVALUATION")
			var runs []struct {
				ID         string
				IsOutdated bool
			}
			if err := db.DB(ctx).Table("ticket_ai_reevaluations").Select("id, is_outdated").
				Where("ticket_id = ?", ticketID).Find(&runs).Error; err != nil || len(runs) != 2 {
				t.Fatalf("unexpected AI runs: %+v, err=%v", runs, err)
			}
			for _, run := range runs {
				if run.IsOutdated != (run.ID == pendingID) {
					t.Fatalf("unexpected AI run state: %+v", run)
				}
			}
			var activities []struct {
				ActorID, ActorRole, Summary string
				OldStatus, NewStatus        *string
			}
			if err := db.DB(ctx).Table("public_activity_events").
				Where("ticket_id = ? AND type = 'TICKET_UPDATED'", ticketID).Find(&activities).Error; err != nil || len(activities) != 1 {
				t.Fatalf("public activities = %+v, err=%v", activities, err)
			}
			event := activities[0]
			if event.ActorID != reviewerID || event.ActorRole != "REVIEWER" || event.OldStatus != nil || event.NewStatus != nil ||
				event.Summary == "" || strings.Contains(event.Summary, patched.Title) || strings.Contains(event.Summary, original.Summary) {
				t.Fatalf("invalid public activity: %+v", event)
			}
			public := send(t, app, "GET", "/api/v1/campus/tickets/"+number, "", reporterCookie)
			public.want(t, 200, "TICKET_UPDATED")
			for _, private := range []string{reviewerID, "reviewer@ku.th", original.Title, original.Summary, "changedFields"} {
				if strings.Contains(string(public.body), private) {
					t.Fatalf("public response exposed audit data %q: %s", private, public.body)
				}
			}

			var auditEntries []struct {
				ActorUserID, ActorType string
				ActorRoles, Details    []byte
			}
			if err := db.DB(ctx).Table("audit_logs").
				Where("entity_type = 'TICKET' AND entity_id = ? AND action = 'UPDATE_TICKET'", ticketID).
				Find(&auditEntries).Error; err != nil || len(auditEntries) != 1 {
				t.Fatalf("ticket audit entries = %+v, err=%v", auditEntries, err)
			}
			entry := auditEntries[0]
			var diff struct {
				ChangedFields []string
				Before, After metadataFields
			}
			if err := json.Unmarshal(entry.Details, &diff); err != nil {
				t.Fatal(err)
			}
			slices.Sort(diff.ChangedFields)
			if entry.ActorType != "USER" || entry.ActorUserID != reviewerID || !strings.Contains(string(entry.ActorRoles), "REVIEWER") ||
				diff.Before != original || diff.After != patched ||
				!slices.Equal(diff.ChangedFields, []string{"categoryId", "severity", "summary", "title"}) {
				t.Fatalf("unexpected UPDATE_TICKET audit: %+v, diff=%+v", entry, diff)
			}
		})
	}

	activePath := workspace + seedMetadataTicket(ctx, t, db, "TKT-2026-00004", "CONFIRMED", original.CategoryID, reviewerID, beforeUpdate)
	finalPath := workspace + seedMetadataTicket(ctx, t, db, "TKT-2026-00005", "RESOLVED", original.CategoryID, reviewerID, beforeUpdate)
	ownedTicketID := seedMetadataTicket(ctx, t, db, "TKT-2026-00006", "CONFIRMED", original.CategoryID, reviewerID, beforeUpdate)
	runSQL(t, `
		INSERT INTO reports (report_number, reporter_id, status, title, description, location_name, lat, lng, submitted_at, ticket_id)
		VALUES ('RPT-2026-00004', ?, 'CONFIRMED', 'Lamp', 'Broken lamp', 'Gate', 13.85, 100.56, ?, ?)
	`, ownerID, beforeUpdate, ownedTicketID)
	payload := encode(t, edited)
	for _, tc := range []struct {
		name, path, body, code string
		cookies                []*http.Cookie
		status                 int
	}{
		{name: "Final", path: finalPath, body: payload, code: "TICKET_IS_FINAL", status: 409, cookies: []*http.Cookie{reviewerCookie}},
		{name: "Own ticket", path: workspace + ownedTicketID, body: payload, code: "SEPARATION_OF_DUTIES_VIOLATION", status: 403, cookies: []*http.Cookie{ownerCookie}},
		{name: "Administrator", path: activePath, body: payload, code: "ADMIN_NON_OPERATIONAL", status: 403, cookies: []*http.Cookie{adminCookie}},
		{name: "Non-reviewer", path: activePath, body: payload, code: "FORBIDDEN", status: 403, cookies: []*http.Cookie{reporterCookie}},
		{name: "Unauthenticated", path: activePath, body: payload, code: "UNAUTHENTICATED", status: 401},
		{name: "Missing ticket", path: workspace + uuid.NewString(), body: payload, code: "NOT_FOUND", status: 404, cookies: []*http.Cookie{reviewerCookie}},
		{name: "Malformed ticket ID", path: workspace + "not-a-uuid", body: payload, code: "INVALID_REQUEST", status: 400, cookies: []*http.Cookie{reviewerCookie}},
		{name: "Malformed JSON", path: activePath, body: "{", code: "INVALID_REQUEST", status: 400, cookies: []*http.Cookie{reviewerCookie}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			send(t, app, "PATCH", tc.path, tc.body, tc.cookies...).want(t, tc.status, tc.code)
		})
	}

	for _, tc := range []struct {
		name, origin, media string
		status              int
	}{
		{name: "Cross origin", origin: "https://example.test", media: "application/json", status: 403},
		{name: "Unsupported media", origin: origin, media: "text/plain", status: 415},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), "PATCH", activePath, strings.NewReader(payload))
			req.AddCookie(reviewerCookie)
			req.Header.Set("Origin", tc.origin)
			req.Header.Set("Content-Type", tc.media)
			res, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = res.Body.Close() }()
			if res.StatusCode != tc.status {
				t.Fatalf("status = %d, want %d", res.StatusCode, tc.status)
			}
		})
	}
	for _, tc := range []struct {
		name   string
		code   string
		mutate func(*metadataFields)
	}{
		{
			name: "Blank title", code: "VALIDATION_ERROR",
			mutate: func(m *metadataFields) { m.Title = "  " },
		},
		{
			name: "Long title", code: "VALIDATION_ERROR",
			mutate: func(m *metadataFields) { m.Title = strings.Repeat("ก", 201) },
		},
		{
			name: "Blank summary", code: "VALIDATION_ERROR",
			mutate: func(m *metadataFields) { m.Summary = "  " },
		},
		{
			name: "Long summary", code: "VALIDATION_ERROR",
			mutate: func(m *metadataFields) { m.Summary = strings.Repeat("ก", 5001) },
		},
		{
			name: "Invalid severity", code: "VALIDATION_ERROR",
			mutate: func(m *metadataFields) { m.Severity = "URGENT" },
		},
		{
			name: "Disabled category", code: "CATEGORY_UNAVAILABLE",
			mutate: func(m *metadataFields) { m.CategoryID = categories[2].ID },
		},
		{
			name: "Unknown category", code: "CATEGORY_UNAVAILABLE",
			mutate: func(m *metadataFields) { m.CategoryID = uuid.NewString() },
		},
		{
			name: "Malformed category", code: "VALIDATION_ERROR",
			mutate: func(m *metadataFields) { m.CategoryID = "bad-id" },
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			invalid := edited
			tc.mutate(&invalid)
			res := send(t, app, "PATCH", activePath, encode(t, invalid), reviewerCookie)
			res.want(t, 422, "")
			envelope := reviewJSON[struct{ Error struct{ Code string } }](t, res)
			if envelope.Error.Code != tc.code {
				t.Fatalf("error code = %q, want %q", envelope.Error.Code, tc.code)
			}
		})
	}
	t.Run("Audit failure rolls back the edit", func(t *testing.T) {
		runSQL(t, "ALTER TABLE audit_logs ADD CONSTRAINT test_reject_ticket_edit CHECK (action <> 'UPDATE_TICKET') NOT VALID")
		t.Cleanup(func() {
			if err := db.DB(context.WithoutCancel(ctx)).Exec("ALTER TABLE audit_logs DROP CONSTRAINT test_reject_ticket_edit").Error; err != nil {
				t.Error(err)
			}
		})
		send(t, app, "PATCH", activePath, payload, reviewerCookie).want(t, 500, "INTERNAL_ERROR")
		detail := send(t, app, "GET", workspace+"TKT-2026-00004", "", reviewerCookie)
		detail.want(t, 200, original.Title)
		ticket := reviewJSON[review.TicketDetail](t, detail)
		if ticket.ReevaluationRevision != 2 || len(ticket.PublicActivities) != 0 {
			t.Fatalf("failed write left partial ticket changes: %+v", ticket)
		}
		if err := reviewerService.Wait(ctx); err != nil {
			t.Fatal(err)
		}
		select {
		case call := <-embeddings:
			t.Fatalf("failed write dispatched an embedding: %+v", call.input)
		default:
		}
	})
}

func TestTicketUpdatedActivityMigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	const version = "20261203074732"
	runGoose := func(args ...string) (string, error) {
		t.Helper()
		limit, cancel := context.WithTimeout(ctx, 3*time.Minute)
		defer cancel()
		cmd := exec.CommandContext(limit, "go", append([]string{
			"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations",
		}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		output, err := cmd.CombinedOutput()
		return strings.ReplaceAll(string(output), dsn, "[database URL]"), err
	}
	requireGoose := func(args ...string) {
		t.Helper()
		output, err := runGoose(args...)
		if err != nil {
			t.Fatalf("goose %v: %v\n%s", args, err, output)
		}
	}
	requireGoose("down-to", version)

	reviewerID := uuid.NewString()
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec(`
			INSERT INTO users (id, auth_provider, provider_subject_id, username, real_name, email)
			VALUES (?, 'GOOGLE', 'migration-reviewer', 'migration_reviewer', 'Migration Reviewer', 'migration@ku.th')
		`, reviewerID).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec("INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER')", reviewerID).Error
	}); err != nil {
		t.Fatal(err)
	}
	var categoryID string
	if err := db.DB(ctx).Table("categories").Limit(1).Pluck("id", &categoryID).Error; err != nil || categoryID == "" {
		t.Fatalf("expected migration test category, got err=%v", err)
	}
	ticketID := uuid.NewString()
	if err := db.DB(ctx).Exec(`
		INSERT INTO tickets (id, ticket_number, title, summary, category_id, severity, location_name, lat, lng, confirmed_by)
		VALUES (?, 'TKT-2026-00001', 'Migration fixture', 'Migration fixture', ?, 'LOW', 'Gate', 13.85, 100.56, ?)
	`, ticketID, categoryID, reviewerID).Error; err != nil {
		t.Fatal(err)
	}
	insertActivity := func(activityType string) error {
		return db.DB(ctx).Exec(`
			INSERT INTO public_activity_events (ticket_id, type, actor_id, actor_role, summary)
			VALUES (?, ?, ?, 'REVIEWER', 'Migration fixture')
		`, ticketID, activityType, reviewerID).Error
	}
	if err := insertActivity("TICKET_UPDATED"); err != nil {
		t.Fatalf("apply did not permit new event: %v", err)
	}
	if output, err := runGoose("down"); err == nil || !strings.Contains(output, "Cannot downgrade public activity while ticket metadata update events exist") {
		t.Fatalf("downgrade should fail when a TICKET_UPDATED event exists: %v\n%s", err, output)
	}
	var count int64
	if err := db.DB(ctx).Table("public_activity_events").Where("ticket_id = ? AND type = 'TICKET_UPDATED'", ticketID).
		Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("failed downgrade changed existing event: count=%d, err=%v", count, err)
	}
	if err := db.DB(ctx).Exec("DELETE FROM public_activity_events WHERE ticket_id = ?", ticketID).Error; err != nil {
		t.Fatal(err)
	}
	requireGoose("down")
	var constraintError *pgconn.PgError
	if err := insertActivity("TICKET_UPDATED"); !errors.As(err, &constraintError) || constraintError.Code != "23514" {
		t.Fatalf("prior constraint did not reject TICKET_UPDATED: %v", err)
	}
	if err := insertActivity("TICKET_CONFIRMED"); err != nil {
		t.Fatalf("prior constraint rejected a canonical activity: %v", err)
	}
	requireGoose("up-to", version)
	if err := insertActivity("TICKET_UPDATED"); err != nil {
		t.Fatalf("reapply did not permit new activity: %v", err)
	}
}
