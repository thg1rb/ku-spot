package bootstrap

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type resolutionHook struct{ calls atomic.Int32 }

func (h *resolutionHook) OnResolved(context.Context, string) { h.calls.Add(1) }

func TestPhase6MigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	for _, step := range []struct {
		args    []string
		present bool
	}{
		{nil, true}, {[]string{"down-to", "20261129065721"}, false}, {[]string{"up-to", "20261129110647"}, true},
	} {
		if len(step.args) > 0 {
			args := append([]string{"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations"}, step.args...)
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
			cmd := exec.CommandContext(ctx, "go", args...)
			cmd.Dir = "../.."
			cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
			output, err := cmd.CombinedOutput()
			cancel()
			if err != nil {
				t.Fatalf("migration %v: %v %s", step.args, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
			}
		}
		for _, table := range []string{"ticket_affected_users", "activity_evidence_images"} {
			if db.DB(t.Context()).Migrator().HasTable(table) != step.present {
				t.Fatalf("%s presence after %v", table, step.args)
			}
		}
	}
}

func TestDepartmentPublicPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	const origin = "http://localhost:3000"
	now := time.Date(2026, 11, 29, 17, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	app := platform.NewServer(nil, nil)
	auth, _, master, audit := registerIdentity(app, db, config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}},
		provider{accounts: map[string]identity.ExternalIdentity{
			"one": account("one@ku.th", "one"), "two": account("two@ku.th", "two"),
			"outsider": account("outsider@ku.th", "outsider"), "reporter": account("reporter@ku.th", "reporter"),
			"admin": account("admin@ku.th", "admin"),
		}}, clock)
	objects := storage.NewMemory()
	if _, _, _, err := registerReports(app, db, auth, objects, reportLocations{master}, audit, nil, nil, clock); err != nil {
		t.Fatal(err)
	}
	hook := &resolutionHook{}
	service, activity := registerTicketOperations(app, db, auth, objects, audit, hook, clock)
	cookies := map[string]*http.Cookie{}
	ids := map[string]string{}
	names := map[string]string{}
	for _, person := range []string{"one", "two", "outsider", "reporter", "admin"} {
		_, cookies[person] = login(t, app, person, "/")
		ids[person], names[person] = me(t, app, cookies[person])
	}
	execute := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	var categories, depts, locations []string
	for table, target := range map[string]*[]string{"categories": &categories, "departments": &depts, "campus_locations": &locations} {
		if err := db.DB(ctx).Table(table).Order("id").Pluck("id", target).Error; err != nil || len(*target) == 0 {
			t.Fatalf("seed %s: %v", table, err)
		}
	}
	for index, person := range []string{"one", "two", "outsider", "reporter"} {
		deptIndex := index
		if person == "reporter" {
			deptIndex = 0
		}
		if err := db.WithTx(ctx, func(tx context.Context) error {
			if err := db.DB(tx).Exec("UPDATE users SET department_id=? WHERE id=?", depts[deptIndex], ids[person]).Error; err != nil {
				return err
			}
			return db.DB(tx).Exec("INSERT INTO user_roles(user_id,role) VALUES (?, 'DEPARTMENT_STAFF')", ids[person]).Error
		}); err != nil {
			t.Fatal(err)
		}
	}
	makeTicket := func(number, status string) string {
		id := uuid.NewString()
		execute(`INSERT INTO tickets(id,ticket_number,title,summary,status,severity,category_id,location_id,location_name,lat,lng,confirmed_by,confirmed_at)
			VALUES (?,?,'Lighting','Gate needs light',?,'HIGH',?,?,'Gate',13.85,100.56,?,?)`, id, number, status, categories[0], locations[0], ids["one"], now)
		for _, dept := range depts[:2] {
			execute("INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by) VALUES (?,?,?)", id, dept, ids["one"])
		}
		return id
	}
	const api = "/api/v1"
	const public = api + "/public"
	const workspace = api + "/department/tickets"
	const number = "TKT-2026-00001"
	const rpt = "RPT-2026-00001"
	ticket := makeTicket(number, "CONFIRMED")
	path := api + "/tickets/" + ticket
	execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,ticket_id)
		VALUES (?,?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,?,?)`, rpt, ids["reporter"], now, ticket)
	for i, status := range []string{"PENDING_REVIEW", "REJECTED", "CANCELLED"} {
		num := fmt.Sprintf("RPT-2026-%05d", i+2)
		var cancelled *time.Time
		if status == "CANCELLED" {
			cancelled = &now
		}
		execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,cancelled_at,rejection_reason)
			VALUES (?,?,?,'PRIVATE_REPORT','Private','Gate',13.85,100.56,?,?, 'Reason')`, num, ids["reporter"], status, now, cancelled)
		send(t, app, "GET", public+"/reports/"+num, "").want(t, 404, "NOT_FOUND")
	}
	execute("INSERT INTO reports(reporter_id,title) VALUES (?, 'PRIVATE_DRAFT')", ids["reporter"])
	for _, route := range []string{"/tickets", "/tickets/map", "/tickets/" + number, "/reports/" + rpt, "/users/" + strings.ToUpper(names["reporter"])} {
		res := send(t, app, "GET", public+route, "")
		res.want(t, 200, "")
		for _, key := range []string{"realName", "email", "providerSubjectId", "avatarUrl", "PRIVATE_REPORT", "PRIVATE_DRAFT", "threadMessages"} {
			if bytes.Contains(res.body, []byte(key)) {
				t.Fatalf("%s leaked %s: %s", route, key, res.body)
			}
		}
	}
	send(t, app, "GET", public+"/users/"+names["admin"], "").want(t, 404, "NOT_FOUND")
	send(t, app, "PATCH", api+"/me/username", `{"username":"RenamedReporter"}`, cookies["reporter"]).want(t, 200, "RenamedReporter")
	for _, route := range []string{"/tickets/" + number, "/reports/" + rpt, "/users/renamedreporter"} {
		send(t, app, "GET", public+route, "").want(t, 200, "RenamedReporter")
	}
	send(t, app, "GET", public+"/users/"+names["reporter"], "").want(t, 404, "NOT_FOUND")
	query := url.Values{"q": {"Lighting"}, "status": {"CONFIRMED,IN_PROGRESS"}, "severity": {"HIGH"}, "locationId": {locations[0]},
		"departmentId": {depts[0]}, "categoryId": {categories[0]}, "dateFrom": {"2026-11-30"}, "dateTo": {"2026-11-30"}}
	for _, size := range []string{"25", "50", "100"} {
		query.Set("pageSize", size)
		send(t, app, "GET", public+"/tickets?"+query.Encode(), "").want(t, 200, number)
		send(t, app, "GET", public+"/tickets/map?"+query.Encode(), "").want(t, 200, number)
	}
	for _, query := range []string{"q=%00", "pageSize=24", "severity=invalid", "dateFrom=2026-02-30", "categoryId=broken", "status=BAD"} {
		send(t, app, "GET", public+"/tickets?"+query, "").want(t, 400, "INVALID_REQUEST")
	}
	send(t, app, "GET", public+"/tickets?dateTo=2026-11-29", "").want(t, 200, `"items":[]`)
	send(t, app, "GET", workspace, "", cookies["one"]).want(t, 200, number)
	send(t, app, "GET", workspace+"/"+number, "", cookies["reporter"]).want(t, 200, `"isSelfReported":true`)
	send(t, app, "GET", workspace+"/"+number, "", cookies["outsider"]).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", path+"/start", "", cookies["outsider"]).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", path+"/start", "", cookies["reporter"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "POST", path+"/start", "", cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", path+"/start", "", cookies["one"]).want(t, 200, "IN_PROGRESS")
	send(t, app, "POST", path+"/start", "", cookies["one"]).want(t, 409, "TRANSITION_FORBIDDEN")
	for i := 0; i < 2; i++ {
		send(t, app, "PUT", path+"/affected", "", cookies["outsider"]).want(t, 200, `"affectedCount":1`)
	}
	send(t, app, "GET", public+"/tickets/"+number, "", cookies["outsider"]).want(t, 200, `"viewerHasMarkedAffected":true`)
	send(t, app, "GET", public+"/tickets/"+number, "").want(t, 200, `"reportCount":1`)
	send(t, app, "DELETE", path+"/affected", "", cookies["outsider"]).want(t, 200, `"affectedCount":0`)
	send(t, app, "PUT", path+"/affected", "", cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	if hook.calls.Load() != 0 {
		t.Fatal("affected mutation dispatched a notification")
	}
	const images = api + "/media/activity-images"
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 2, 2)), nil); err != nil {
		t.Fatal(err)
	}
	exif := []byte{0xff, 0xe1, 0, 10, 'E', 'x', 'i', 'f', 0, 0, 0, 0}
	raw := append(append(append([]byte{}, encoded.Bytes()[:2]...), exif...), encoded.Bytes()[2:]...)
	upload := func() string {
		res := mediaUploadAt(t, app, cookies["one"], origin, images, raw)
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}
	imageID, expiredID := upload(), upload()
	send(t, app, "GET", images+"/"+imageID, "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", images+"/"+imageID, "", cookies["two"]).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", images+"/"+imageID, "", cookies["one"]).want(t, 200, "")
	send(t, app, "POST", path+"/actions", fmt.Sprintf(`{"summary":"Inspected","evidenceImageIds":[%q,%q]}`, imageID, imageID), cookies["one"]).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "POST", path+"/actions", fmt.Sprintf(`{"summary":"Inspected","evidenceImageIds":[%q]}`, imageID), cookies["one"]).want(t, 201, imageID)
	res := send(t, app, "GET", images+"/"+imageID, "")
	res.want(t, 200, "")
	if bytes.Contains(res.body, []byte("Exif")) || res.Header.Get("Cache-Control") != "public, max-age=3600, immutable" || res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("incorrect public image response")
	}
	var expiredKey string
	if err := db.DB(ctx).Table("activity_evidence_images").Select("storage_key").Where("id=?", expiredID).Scan(&expiredKey).Error; err != nil {
		t.Fatal(err)
	}
	execute("UPDATE activity_evidence_images SET expires_at=? WHERE id=?", now.Add(-time.Minute), expiredID)
	if count, err := activity.PurgeExpiredActivityImages(ctx); err != nil || count != 1 {
		t.Fatalf("purge: %d %v", count, err)
	}
	if _, err := objects.Get(ctx, expiredKey); err == nil {
		t.Fatal("expired object survived purge")
	}
	send(t, app, "GET", images+"/"+imageID, "").want(t, 200, "")
	send(t, app, "POST", path+"/departments/complete", `{"note":"Fixed"}`, cookies["one"]).want(t, 200, `"autoResolved":false`)
	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["one"]).want(t, 409, "ALREADY_COMPLETED")
	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["two"]).want(t, 200, `"autoResolved":true`)
	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["two"]).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "PUT", path+"/affected", "", cookies["one"]).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "GET", public+"/tickets/"+number, "").want(t, 200, "Fixed")
	race := makeTicket("TKT-2026-00002", "WAITING_INFORMATION")
	racePath := api + "/tickets/" + race
	send(t, app, "POST", racePath+"/resume", "", cookies["two"]).want(t, 200, "IN_PROGRESS")
	var wg sync.WaitGroup
	gate := make(chan struct{})
	results := make(chan response, 2)
	for _, person := range []string{"one", "two"} {
		wg.Go(func() {
			<-gate
			results <- send(t, app, "POST", racePath+"/departments/complete", `{}`, cookies[person])
		})
	}
	close(gate)
	wg.Wait()
	close(results)
	resolved := 0
	for result := range results {
		result.want(t, 200, "")
		if reviewJSON[struct{ AutoResolved bool }](t, result).AutoResolved {
			resolved++
		}
	}
	if resolved != 1 {
		t.Fatalf("concurrent requests resolved %d times", resolved)
	}
	for _, id := range []string{ticket, race} {
		var count int64
		err := db.DB(ctx).Table("public_activity_events").Where("ticket_id=? AND type='AUTO_RESOLVED' AND actor_role='SYSTEM' AND actor_id IS NULL", id).Count(&count).Error
		if err != nil || count != 1 {
			t.Fatalf("auto-resolution activity count: %d %v", count, err)
		}
	}
	if err := service.Wait(ctx); err != nil || hook.calls.Load() != 2 {
		t.Fatalf("expected one hook per resolution: %d, %v", hook.calls.Load(), err)
	}
}
