package bootstrap

import (
	"context"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestBaselineMigrationsRoundTripPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	app := platform.NewServer(db, healthyReadinessGateway{})
	runGoose := func(args ...string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
		defer cancel()
		command := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations")
		command.Args = append(command.Args, args...)
		command.Dir = "../.."
		command.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("goose %v: %v\n%s", args, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
		}
	}

	count := func(query string, want int) {
		t.Helper()
		var got int
		if err := db.DB(t.Context()).Raw(query).Scan(&got).Error; err != nil || got != want {
			t.Fatalf("%s: got %d want %d: %v", query, got, want, err)
		}
	}
	verify := func() {
		t.Helper()
		send(t, app, "GET", "/readyz", "").want(t, 200, `"db":"ok"`)
		count("select count(*) from pg_tables where schemaname=current_schema() and tablename!='goose_db_version'", 28)
		for _, name := range strings.Fields("campuses categories campus_locations departments users user_roles sessions record_sequences audit_logs tickets reports report_images thread_messages thread_message_images feedback_submissions feedback_dissatisfaction_reasons email_notification_logs ai_analysis_runs ai_analysis_severity_details ai_analysis_recommended_departments ticket_embeddings ticket_ai_reevaluations ai_triage_policies ai_model_settings ticket_department_assignments public_activity_events activity_evidence_images ticket_affected_users") {
			count("select count(*) from pg_tables where schemaname=current_schema() and tablename='"+name+"'", 1)
		}
		for table, want := range map[string]int{"campuses": 4, "categories": 6, "departments": 5, "campus_locations": 10, "ai_triage_policies": 1, "ai_model_settings": 1} {
			count("select count(*) from "+table, want)
		}
	}
	empty := func() {
		count("select count(*) from pg_class where relnamespace=current_schema()::regnamespace and relname not like 'goose_db_version%'", 0)
		count("select count(*) from pg_proc where pronamespace=current_schema()::regnamespace", 0)
	}
	verify()
	for range 8 {
		runGoose("down")
	}
	empty()
	for range 8 {
		runGoose("up-by-one")
	}
	verify()
	runGoose("down-to", "0")
	empty()
	runGoose("up")
	verify()
}
