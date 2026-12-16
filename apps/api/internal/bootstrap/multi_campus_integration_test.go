package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	reviewDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/adapters/outbound/postgres"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func TestRequireTicketCampusPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	seedReviewer := func(username, campusCode string) string {
		t.Helper()
		id := uuid.NewString()
		err := db.DB(ctx).Exec(`
			WITH reviewer AS (
				INSERT INTO users (id, auth_provider, provider_subject_id, username, real_name, email, reviewer_campus_id)
				VALUES (?, 'GOOGLE', ?, ?, 'Test Reviewer', ?, (SELECT id FROM campuses WHERE code = ?)) RETURNING id
			)
			INSERT INTO user_roles (user_id, role)
			SELECT id, 'REVIEWER' FROM reviewer
		`, id, username, username, username+"@ku.th", campusCode).Error
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	inScope := seedReviewer("bangkhen_reviewer", "BKN")
	outOfScope := seedReviewer("sriracha_reviewer", "SRC")
	var category struct{ ID string }
	if err := db.DB(ctx).Table("categories").Select("id").Take(&category).Error; err != nil {
		t.Fatal(err)
	}
	id := seedMetadataTicket(ctx, t, db, "TKT-2026-00001", "CONFIRMED", category.ID, inScope, time.Now())
	repo := reviewDB.New(db, nil)
	for _, tc := range []struct {
		name, id, actor string
		want            error
	}{
		{name: "missing", id: uuid.NewString(), actor: inScope, want: ticket.ErrNotFound},
		{name: "outside campus", id: id, actor: outOfScope, want: apperror.Forbidden},
		{name: "inside campus", id: id, actor: inScope},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := repo.RequireTicketCampus(t.Context(), tc.id, tc.actor); !errors.Is(err, tc.want) {
				t.Fatalf("RequireTicketCampus error = %v; want %v", err, tc.want)
			}
		})
	}
}

func TestPostgresCampusAccessInvariants(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	var bkn, src string
	if err := db.DB(ctx).Raw("SELECT id FROM campuses WHERE code = 'BKN'").Scan(&bkn).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Raw("SELECT id FROM campuses WHERE code = 'SRC'").Scan(&src).Error; err != nil {
		t.Fatal(err)
	}
	var dept string
	if err := db.DB(ctx).Raw("SELECT id FROM departments WHERE campus_id = ? ORDER BY id LIMIT 1", bkn).Scan(&dept).Error; err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name       string
		roles      []string
		department *string
		admin      *string
		reviewer   *string
		valid      bool
	}{
		{name: "reporter", roles: []string{"REPORTER"}, valid: true},
		{name: "global admin", roles: []string{"ADMINISTRATOR"}, valid: true},
		{name: "global admin with campus", roles: []string{"ADMINISTRATOR"}, admin: &bkn},
		{name: "campus admin", roles: []string{"CAMPUS_ADMINISTRATOR"}, admin: &src, valid: true},
		{name: "campus admin missing campus", roles: []string{"CAMPUS_ADMINISTRATOR"}},
		{name: "campus admin combined", roles: []string{"CAMPUS_ADMINISTRATOR", "REPORTER"}, admin: &src},
		{name: "single campus reviewer", roles: []string{"REVIEWER", "REPORTER"}, reviewer: &bkn, valid: true},
		{name: "combined roles same campus", roles: []string{"REVIEWER", "DEPARTMENT_STAFF"}, reviewer: &bkn, department: &dept, valid: true},
		{name: "combined roles cross campus", roles: []string{"REVIEWER", "DEPARTMENT_STAFF"}, reviewer: &src, department: &dept},
		{name: "no roles"},
		{name: "reviewer missing scope", roles: []string{"REVIEWER"}},
		{name: "orphan scope", roles: []string{"REPORTER"}, reviewer: &bkn},
		{name: "staff scoped by department", roles: []string{"DEPARTMENT_STAFF"}, department: &dept, valid: true},
		{name: "staff missing department", roles: []string{"DEPARTMENT_STAFF"}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			id := uuid.NewString()
			err := db.WithTx(ctx, func(tx context.Context) error {
				query := db.DB(tx)
				if err := query.Exec(`INSERT INTO users (id, auth_provider, provider_subject_id,
					username, real_name, email, department_id, admin_campus_id, reviewer_campus_id)
					VALUES (?, 'GOOGLE', ?, ?, 'Campus Tester', 'tester@ku.th', ?, ?, ?)`,
					id, id, "test_"+id[:8], tc.department, tc.admin, tc.reviewer).Error; err != nil {
					return err
				}
				for _, role := range tc.roles {
					if err := query.Exec("INSERT INTO user_roles (user_id, role) VALUES (?, ?)", id, role).Error; err != nil {
						return err
					}
				}
				return nil
			})
			if tc.valid {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) || pgErr.Code != "23514" {
				t.Fatalf("expected access check violation, got %v", err)
			}
		})
	}
}

func TestCampusReportAndScopedAdminPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	settings := config.Auth{AppBaseURL: "http://localhost:3000", BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "admin": account("admin@ku.th", "admin"),
		"campus-admin": account("local@ku.th", "campus_admin"),
	}}, time.Now)
	if _, _, _, err := registerReports(app, db, auth, storage.NewMemory(), master, audit, nil, nil, nil, time.Now); err != nil {
		t.Fatal(err)
	}
	_, owner := login(t, app, "owner", "/")
	_, admin := login(t, app, "admin", "/")
	_, campusAdmin := login(t, app, "campus-admin", "/")
	ownerID, _ := me(t, app, owner)
	adminID, _ := me(t, app, campusAdmin)
	campus := func(code string) string {
		t.Helper()
		var id string
		if err := db.DB(ctx).Raw("SELECT id FROM campuses WHERE code = ?", code).Scan(&id).Error; err != nil || id == "" {
			t.Fatalf("campus %s: %s, %v", code, id, err)
		}
		return id
	}
	bkn, src := campus("BKN"), campus("SRC")
	send(t, app, "PATCH", "/api/v1/me/campus", fmt.Sprintf(`{"campusId":%q}`, src), owner).want(t, 200, src)
	send(t, app, "POST", "/api/v1/reports/drafts", fmt.Sprintf(`{"campusId":%q,"lat":13.8476,"lng":100.5696}`, src), owner).want(t, 422, "VALIDATION_ERROR")
	draft := readReport(t, send(t, app, "POST", "/api/v1/reports/drafts",
		fmt.Sprintf(`{"campusId":%q,"locationName":"Sriracha","lat":13.12089,"lng":100.91940}`, src), owner), 201, "DRAFT")
	send(t, app, "PATCH", "/api/v1/reports/"+draft.ID+"/draft",
		fmt.Sprintf(`{"campusId":%q}`, bkn), owner).want(t, 200, `"location":null`)
	send(t, app, "PATCH", "/api/v1/admin/users/"+adminID,
		fmt.Sprintf(`{"adminCampusId":%q,"roles":["CAMPUS_ADMINISTRATOR"]}`, src), admin).want(t, 200, "CAMPUS_ADMINISTRATOR")
	send(t, app, "PATCH", "/api/v1/admin/users/"+ownerID, `{"roles":["REPORTER","REVIEWER"]}`, admin).want(t, 403, "FORBIDDEN")
	send(t, app, "PATCH", "/api/v1/admin/users/"+ownerID, `{"isActive":false}`, campusAdmin).want(t, 403, "FORBIDDEN")
	send(t, app, "PATCH", "/api/v1/admin/users/"+ownerID, `{"reporter":false}`, campusAdmin).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "PATCH", "/api/v1/admin/users/"+ownerID, `{"reviewer":true,"reporter":false}`, campusAdmin).want(t, 200, fmt.Sprintf(`"reviewerCampusId":%q`, src))
	send(t, app, "PATCH", "/api/v1/admin/users/"+ownerID, `{"reviewer":false}`, campusAdmin).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "PATCH", "/api/v1/admin/users/"+ownerID, `{"reviewer":false,"reporter":true}`, campusAdmin).want(t, 200, `"reviewerCampusId":null`)
	send(t, app, "GET", "/api/v1/admin/audit-logs?campusId="+bkn, "", campusAdmin).want(t, 403, "FORBIDDEN")
	send(t, app, "PATCH", "/api/v1/admin/campuses/"+src, `{"isActive":false}`, admin).want(t, 200, `"isActive":false`)
	send(t, app, "POST", "/api/v1/reports/drafts", fmt.Sprintf(`{"campusId":%q}`, src), owner).want(t, 422, "VALIDATION_ERROR")
}

func setReviewerTestCampus(ctx context.Context, t *testing.T, db *database.Connection, id, campusCode string) {
	t.Helper()
	if err := db.DB(ctx).Exec(
		"UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = ?) WHERE id = ?",
		campusCode, id,
	).Error; err != nil {
		t.Fatal(err)
	}
}
