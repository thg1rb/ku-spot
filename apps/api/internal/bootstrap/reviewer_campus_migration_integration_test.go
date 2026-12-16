package bootstrap

import (
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestSingleCampusReviewerMigrationPostgres(t *testing.T) {
	const prior = "20261215120000"
	const current = "20261216040523"
	const bangkhen = "b5500000-0000-4000-8000-000000000001"
	const sriracha = "b5500000-0000-4000-8000-000000000003"
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	migrate := func(direction, version string) {
		t.Helper()
		cmd := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations", direction, version)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("Goose %s %s: %v\n%s", direction, version, err, strings.ReplaceAll(string(out), dsn, "[database URL]"))
		}
	}
	migrate("down-to", prior)
	var department string
	if err := db.DB(ctx).Raw("SELECT id FROM departments WHERE campus_id = ? ORDER BY id LIMIT 1", bangkhen).Scan(&department).Error; err != nil || department == "" {
		t.Fatalf("load Bangkhen department: %v", err)
	}
	run := func(sql string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	seed := func(name string, dept *string, bknTime *string, srcTime string) string {
		t.Helper()
		id := uuid.NewString()
		run(`
			WITH account AS (
				INSERT INTO users (id, auth_provider, provider_subject_id, username, real_name, email, department_id)
				VALUES (?, 'GOOGLE', ?, ?, 'Test Reviewer', 'reviewer@ku.th', ?) RETURNING id
			), roles AS (
				INSERT INTO user_roles (user_id, role)
				SELECT id, 'REVIEWER' FROM account
				UNION ALL SELECT id, 'DEPARTMENT_STAFF' FROM account WHERE ?::uuid IS NOT NULL
			)
			INSERT INTO reviewer_campuses (user_id, campus_id, assigned_at)
			SELECT account.id, campus::uuid, assignment::timestamptz FROM account
			CROSS JOIN (VALUES (?, ?), (?, ?)) AS legacy(campus, assignment) WHERE assignment IS NOT NULL
		`, id, name, name, dept, dept, bangkhen, bknTime, sriracha, srcTime)
		return id
	}
	early, late := "2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z"
	preferred := seed("preferred", &department, &late, early)
	aligned := seed("aligned", &department, nil, early)
	earliest := seed("earliest", nil, &late, early)
	tied := seed("tied", nil, &early, early)

	assertScopes := func(query string) {
		t.Helper()
		for id, want := range map[string]string{preferred: bangkhen, aligned: bangkhen, earliest: sriracha, tied: bangkhen} {
			var scopes []string
			if err := db.DB(ctx).Raw(query, id).Scan(&scopes).Error; err != nil || len(scopes) != 1 || scopes[0] != want {
				t.Fatalf("Reviewer %s has campuses %v, want %s: %v", id, scopes, want, err)
			}
		}
	}
	assertNewSchema := func() {
		t.Helper()
		if db.DB(ctx).Migrator().HasTable("reviewer_campuses") {
			t.Fatal("legacy Reviewer memberships table remains")
		}
		assertScopes("SELECT reviewer_campus_id FROM users WHERE id = ?")
		err := db.DB(ctx).Exec("UPDATE users SET reviewer_campus_id = ? WHERE id = ?", sriracha, aligned).Error
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
			t.Fatalf("cross-campus Reviewer update: got %v, want check violation", err)
		}
	}

	migrate("up-to", current)
	assertNewSchema()
	migrate("down-to", prior)
	if db.DB(ctx).Migrator().HasColumn("users", "reviewer_campus_id") {
		t.Fatal("rollback did not remove reviewer_campus_id")
	}
	assertScopes("SELECT campus_id FROM reviewer_campuses WHERE user_id = ?")
	migrate("up-to", current)
	assertNewSchema()
}
