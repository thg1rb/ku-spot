package bootstrap

import (
	"bytes"
	"context"

	"encoding/json"
	"fmt"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"image"
	"image/jpeg"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type resolutionHook struct {
	calls    atomic.Int32
	enqueues atomic.Int32
}

func (h *resolutionHook) Enqueue(context.Context, notifications.Event) error {
	h.enqueues.Add(1)
	return nil
}

func (*resolutionHook) Wake() {}

func (h *resolutionHook) OnMajorEvent(_ context.Context, event notifications.Event) {
	if event.Type == notifications.Resolved {
		h.calls.Add(1)
	}
}

func TestPhase6MigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	for _, step := range []struct {
		args    []string
		present bool
	}{
		{nil, true}, {[]string{"down-to", "20261129065911"}, false}, {[]string{"up-to", "20261129110647"}, true},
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
			"inactive": account("inactive@ku.th", "inactive"), "expired": account("expired@ku.th", "expired"), "admin": account("admin@ku.th", "admin"), "reader": account("reader@ku.th", "reader"),
		}}, clock)
	objects := storage.NewMemory()
	if _, _, _, err := registerReports(app, db, auth, objects, master, audit, nil, nil, nil, clock); err != nil {
		t.Fatal(err)
	}
	hook := &resolutionHook{}
	service, activity := registerTicketOperations(app, db, auth, objects, audit, hook, clock)
	threadsHTTP.Register(app.Group("/api/v1"), threads.Service{
		Store:         threadsDB.Repository{Repository: ticketDB.New(db), Connection: db},
		Notifications: hook,
		Audit:         audit,
		Now:           clock,
	}, auth)
	analyticsHTTP.Register(app.Group("/api/v1"), analytics.Service{Store: analyticsDB.Repository{DB: db}}, auth)
	cookies := map[string]*http.Cookie{}
	ids := map[string]string{}
	names := map[string]string{}
	for _, person := range []string{"one", "two", "outsider", "reporter", "admin", "reader", "inactive", "expired"} {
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
	execute("WITH inserted AS (INSERT INTO user_roles(user_id,role) VALUES (?, 'REVIEWER') RETURNING user_id, role) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM inserted WHERE role = 'REVIEWER' ON CONFLICT DO NOTHING", ids["outsider"])
	makeTicket := func(number, status string) string {
		id := uuid.NewString()
		execute(`INSERT INTO tickets(id,ticket_number,title,summary,status,severity,category_id,location_id,location_name,lat,lng,confirmed_by,confirmed_at,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
			VALUES (?,?,'Lighting','Gate needs light',?,'HIGH',?,?,'Gate',13.85,100.56,?,?,2,2,2,2,2,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}')`, id, number, status, categories[0], locations[0], ids["one"], now)
		for _, dept := range depts[:2] {
			execute("INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by) VALUES (?,?,?)", id, dept, ids["one"])
		}
		return id
	}
	execute("UPDATE users SET is_active=false WHERE id=?", ids["inactive"])
	execute("UPDATE sessions SET expires_at=? WHERE user_id=?", now.Add(-time.Second), ids["expired"])

	const api = "/api/v1"
	const public = api + "/campus"
	const workspace = api + "/department/tickets"
	const number = "TKT-2026-00001"
	const rpt = "RPT-2026-00001"
	ticket := makeTicket(number, "CONFIRMED")
	path := api + "/tickets/" + ticket
	execute("UPDATE tickets SET location_detail_note='Under stairwell' WHERE id=?", ticket)
	execute("UPDATE categories SET name='Electrical fixture' WHERE id=?", categories[0])
	execute("UPDATE departments SET name='Searchable maintenance team' WHERE id=?", depts[0])
	for _, query := range []string{number, "Lighting", "needs light", "Gate", "stairwell", "electrical fixture", "maintenance team"} {
		send(t, app, "GET", public+"/tickets?q="+url.QueryEscape(query), "", cookies["outsider"]).want(t, 200, number)
		if query != "maintenance team" {
			send(t, app, "GET", workspace+"?q="+url.QueryEscape(query), "", cookies["one"]).want(t, 200, number)
		}
	}
	send(t, app, "GET", public+"/tickets?q="+url.QueryEscape(number+" Lighting"), "", cookies["outsider"]).want(t, 200, `"items":[]`)
	send(t, app, "GET", workspace+"?q="+url.QueryEscape(number+" Lighting"), "", cookies["one"]).want(t, 200, `"items":[]`)
	confirmedReportID := uuid.NewString()
	reportImgID := uuid.NewString()
	execute(`INSERT INTO reports(id,report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,ticket_id)
		VALUES (?,?,?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,?,?)`, confirmedReportID, rpt, ids["reporter"], now, ticket)
	execute(`INSERT INTO report_images(id,report_id,uploaded_by,storage_key,file_name,mime_type,size_bytes,sort_order)
		VALUES (?,?,?,?, 'lamp.jpg', 'image/jpeg', 128, 0)`, reportImgID, confirmedReportID, ids["reporter"], "reports/"+reportImgID+".jpg")
	for i, status := range []string{"PENDING_REVIEW", "REJECTED", "CANCELLED"} {
		num := fmt.Sprintf("RPT-2026-%05d", i+2)
		var cancelled *time.Time
		if status == "CANCELLED" {
			cancelled = &now
		}
		execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,cancelled_at,rejection_reason)
			VALUES (?,?,?,'PRIVATE_REPORT','Private','Gate',13.85,100.56,?,?, 'Reason')`, num, ids["reporter"], status, now, cancelled)
		send(t, app, "GET", public+"/reports/"+num, "", cookies["outsider"]).want(t, 404, "NOT_FOUND")
	}
	execute("INSERT INTO reports(reporter_id,title) VALUES (?, 'PRIVATE_DRAFT')", ids["reporter"])
	send(t, app, "GET", public+"/tickets?q="+url.QueryEscape("Broken lamp"), "", cookies["outsider"]).want(t, 200, number)
	mapRes := send(t, app, "GET", public+"/tickets/map?q="+url.QueryEscape("Broken lamp"), "", cookies["outsider"])
	mapRes.want(t, 200, number)
	mapRes.want(t, 200, `"/api/v1/media/report-images/`+reportImgID+`"`)
	send(t, app, "GET", public+"/tickets?q=Private", "", cookies["outsider"]).want(t, 200, `"items":[]`)
	invalidSession := &http.Cookie{
		Name: cookies["admin"].Name, Value: "invalid", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode,
	}
	deniedSessions := [][]*http.Cookie{nil, {cookies["inactive"]}, {cookies["expired"]}, {invalidSession}}
	for _, route := range []string{"/tickets", "/tickets/map", "/tickets/" + number, "/reports/" + rpt, "/users/" + strings.ToUpper(names["reporter"]), "/master-data"} {
		send(t, app, "GET", api+"/public"+route, "", cookies["admin"]).want(t, 404, "NOT_FOUND")
		for _, cookie := range deniedSessions {
			send(t, app, "GET", public+route, "", cookie...).want(t, 401, "UNAUTHENTICATED")
		}
		send(t, app, "GET", public+route, "", cookies["admin"]).want(t, 200, "")
		res := send(t, app, "GET", public+route, "", cookies["outsider"])
		res.want(t, 200, "")
		for _, key := range []string{"realName", "email", "providerSubjectId", "avatarUrl", "PRIVATE_REPORT", "PRIVATE_DRAFT", "threadMessages", "severityAssessment", "severityDetails", "riskScore", "safetyRisk"} {
			if bytes.Contains(res.body, []byte(key)) {
				t.Fatalf("%s leaked %s: %s", route, key, res.body)
			}
		}
	}
	send(t, app, "GET", public+"/users/"+names["admin"], "", cookies["outsider"]).want(t, 404, "NOT_FOUND")
	send(t, app, "PATCH", api+"/me/username", `{"username":"RenamedReporter"}`, cookies["reporter"]).want(t, 200, "RenamedReporter")
	for _, route := range []string{"/tickets/" + number, "/reports/" + rpt, "/users/renamedreporter"} {
		send(t, app, "GET", public+route, "", cookies["outsider"]).want(t, 200, "RenamedReporter")
	}
	send(t, app, "GET", public+"/users/"+names["reporter"], "", cookies["outsider"]).want(t, 404, "NOT_FOUND")
	query := url.Values{"q": {"Lighting"}, "status": {"CONFIRMED,IN_PROGRESS"}, "severity": {"HIGH"}, "locationId": {locations[0]},
		"departmentId": {depts[0]}, "categoryId": {categories[0]}, "dateFrom": {"2026-11-30"}, "dateTo": {"2026-11-30"}}
	for _, size := range []string{"25", "50", "100"} {
		query.Set("pageSize", size)
		send(t, app, "GET", public+"/tickets?"+query.Encode(), "", cookies["outsider"]).want(t, 200, number)
		send(t, app, "GET", public+"/tickets/map?"+query.Encode(), "", cookies["outsider"]).want(t, 200, number)
	}
	for _, query := range []string{"q=%00", "pageSize=24", "severity=invalid", "dateFrom=2026-02-30", "categoryId=broken", "status=BAD"} {
		send(t, app, "GET", public+"/tickets?"+query, "", cookies["outsider"]).want(t, 400, "INVALID_REQUEST")
	}
	send(t, app, "GET", public+"/tickets?dateTo=2026-11-29", "", cookies["outsider"]).want(t, 200, `"items":[]`)
	checkWorkspace := func(query, person string, active, resolved, total int64) {
		t.Helper()
		res := send(t, app, "GET", workspace+query, "", cookies[person])
		res.want(t, 200, "")
		list := reviewJSON[tickets.DepartmentList](t, res)
		if list.Items == nil || len(list.Items) != int(total) || list.Pagination.TotalItems != total || list.Pagination.TotalPages != total ||
			list.Summary.DepartmentID != depts[0] || list.Summary.DepartmentName != "Searchable maintenance team" ||
			list.Summary.ActiveCount != active || list.Summary.ResolvedCount != resolved ||
			list.Summary.PendingCount+list.Summary.WaitingOthersCount != active {
			t.Fatalf("%s %s returned unexpected workspace: %s", person, query, res.body)
		}
		if total == 1 && (list.Items[0].TicketNumber != number || list.Items[0].IsSelfReported) {
			t.Fatalf("unexpected eligible item: %s", res.body)
		}
	}
	for _, query := range []string{"?group=active", "?group=active&q=Lighting", "?status=CONFIRMED", "?myCompletion=pending"} {
		checkWorkspace(query, "reporter", 0, 0, 0)
		checkWorkspace(query, "one", 1, 0, 1)
	}
	departmentAnalytics := send(t, app, "GET", api+"/department/analytics", "", cookies["reporter"])
	departmentAnalytics.want(t, 200, number)
	metrics := reviewJSON[struct {
		Summary struct{ TicketCount, ActiveCount int64 }
	}](t, departmentAnalytics)
	if metrics.Summary.TicketCount != 1 || metrics.Summary.ActiveCount != 1 {
		t.Fatalf("department analytics lost self-reported ticket: %s", departmentAnalytics.body)
	}
	send(t, app, "GET", workspace, "", cookies["one"]).want(t, 200, number)
	deniedDetail := send(t, app, "GET", workspace+"/"+number, "", cookies["reporter"])
	deniedDetail.want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	if bytes.Contains(deniedDetail.body, []byte("Gate needs light")) || bytes.Contains(deniedDetail.body, []byte(`"myAssignment"`)) {
		t.Fatalf("denied department workspace leaked data: %s", deniedDetail.body)
	}
	staffDetail := send(t, app, "GET", workspace+"/"+number, "", cookies["one"])
	staffDetail.want(t, 200, `"isSelfReported":false`)
	if got := reviewJSON[tickets.DepartmentDetail](t, staffDetail); got.SeverityAssessment.SeverityDetails != bootstrapSeverityDetails("HIGH") {
		t.Fatalf("Department Ticket severity assessment: %+v", got.SeverityAssessment)
	}
	send(t, app, "GET", workspace+"/TKT-2026-99999", "", cookies["reporter"]).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", public+"/tickets/"+number, "", cookies["reporter"]).want(t, 200, "Gate needs light")
	send(t, app, "GET", workspace+"/"+number, "", cookies["outsider"]).want(t, 403, "FORBIDDEN")
	execute("UPDATE users SET department_id=? WHERE id=?", depts[2], ids["reporter"])
	send(t, app, "GET", workspace+"/"+number, "", cookies["reporter"]).want(t, 403, `"code":"FORBIDDEN"`)
	execute("UPDATE users SET department_id=? WHERE id=?", depts[0], ids["reporter"])
	send(t, app, "POST", path+"/start", "", cookies["outsider"]).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", path+"/start", "", cookies["reporter"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "POST", path+"/start", "", cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", path+"/start", "", cookies["one"]).want(t, 200, "IN_PROGRESS")
	send(t, app, "POST", path+"/start", "", cookies["one"]).want(t, 409, "TRANSITION_FORBIDDEN")
	for i := 0; i < 2; i++ {
		send(t, app, "PUT", path+"/affected", "", cookies["outsider"]).want(t, 200, `"affectedCount":1`)
	}
	t.Run("affected uses FOR SHARE lock", func(t *testing.T) {
		repo := ticketDB.New(db)
		lockCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		err := db.WithTx(lockCtx, func(tx context.Context) error {
			if _, err := repo.LockStatusForShare(tx, ticket); err != nil {
				return err
			}
			// Run PUT /affected on a separate connection while tx holds FOR SHARE.
			send(t, app, "PUT", path+"/affected", "", cookies["reader"]).want(t, 200, `"affectedCount":2`)
			return nil
		})
		if err != nil {
			t.Fatalf("parallel FOR SHARE lock failed: %v", err)
		}
		send(t, app, "DELETE", path+"/affected", "", cookies["reader"]).want(t, 200, `"affectedCount":1`)
	})
	send(t, app, "GET", public+"/tickets/"+number, "", cookies["outsider"]).want(t, 200, `"viewerHasMarkedAffected":true`)
	send(t, app, "GET", public+"/tickets/"+number, "", cookies["outsider"]).want(t, 200, `"reportCount":1`)
	send(t, app, "DELETE", path+"/affected", "", cookies["outsider"]).want(t, 200, `"affectedCount":0`)
	send(t, app, "PUT", path+"/affected", "", cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	if hook.calls.Load() != 0 {
		t.Fatal("affected mutation dispatched a notification")
	}
	for _, operation := range []struct{ path, body string }{
		{"/resume", ""}, {"/actions", `{"summary":"Inspected"}`}, {"/departments/complete", `{}`},
	} {
		send(t, app, "POST", path+operation.path, operation.body, cookies["reporter"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	}
	const images = api + "/media/activity-images"
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 2, 2)), nil); err != nil {
		t.Fatal(err)
	}
	exif := []byte{0xff, 0xe1, 0, 10, 'E', 'x', 'i', 'f', 0, 0, 0, 0}
	raw := append(append(append([]byte{}, encoded.Bytes()[:2]...), exif...), encoded.Bytes()[2:]...)
	upload := func(person string) string {
		res := mediaUploadAt(t, app, cookies[person], origin, images, raw)
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}
	mediaUploadAt(t, app, cookies["reader"], origin, images, raw).want(t, 403, "FORBIDDEN")
	imageID, expiredID := upload("one"), upload("one")
	foreignID := upload("two")
	completionID := upload("one")
	bindAction := func(ids ...string) response {
		payload, err := json.Marshal(map[string]any{"summary": "Inspected", "evidenceImageIds": ids})
		if err != nil {
			t.Fatal(err)
		}
		return send(t, app, "POST", path+"/actions", string(payload), cookies["one"])
	}
	bindAction(foreignID).want(t, 422, "VALIDATION_ERROR")
	bindAction(imageID, expiredID, foreignID, completionID, uuid.NewString(), uuid.NewString()).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "GET", images+"/"+imageID, "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", images+"/"+imageID, "", cookies["two"]).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", images+"/"+imageID, "", cookies["one"]).want(t, 200, "")
	send(t, app, "POST", path+"/actions", fmt.Sprintf(`{"summary":"Inspected","evidenceImageIds":[%q,%q]}`, imageID, imageID), cookies["one"]).want(t, 422, "VALIDATION_ERROR")
	actionRes := send(t, app, "POST", path+"/actions", fmt.Sprintf(`{"summary":"Inspected","evidenceImageIds":[%q]}`, imageID), cookies["one"])
	actionRes.want(t, 201, imageID)
	actionActivityID := reviewJSON[struct{ Activity struct{ ID string } }](t, actionRes).Activity.ID
	bindAction(imageID).want(t, 422, "VALIDATION_ERROR")
	if err := objects.Put(ctx, "reports/"+reportImgID+".jpg", "image/jpeg", encoded.Bytes()); err != nil {
		t.Fatal(err)
	}
	reportImgRoute := api + "/media/report-images/" + reportImgID
	for _, route := range []string{images + "/" + imageID, reportImgRoute} {
		for _, cookie := range deniedSessions {
			send(t, app, "GET", route, "", cookie...).want(t, 401, "UNAUTHENTICATED")
		}
	}
	res := send(t, app, "GET", images+"/"+imageID, "", cookies["admin"])
	res.want(t, 200, "")
	if bytes.Contains(res.body, []byte("Exif")) || res.Header.Get("Cache-Control") != "private, no-store" || res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("incorrect public image response")
	}
	for _, reader := range []string{"admin", "outsider"} {
		reportImgRes := send(t, app, "GET", reportImgRoute, "", cookies[reader])
		reportImgRes.want(t, 200, "")
		if reportImgRes.Header.Get("Cache-Control") != "private, no-store" || reportImgRes.Header.Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("incorrect confirmed report image headers for %s: %v", reader, reportImgRes.Header)
		}
	}
	var expiredKey string
	if err := db.DB(ctx).Table("activity_evidence_images").Select("storage_key").Where("id=?", expiredID).Scan(&expiredKey).Error; err != nil {
		t.Fatal(err)
	}
	execute("UPDATE activity_evidence_images SET expires_at=? WHERE id=?", now.Add(-time.Minute), expiredID)
	bindAction(expiredID).want(t, 422, "VALIDATION_ERROR")
	if count, err := activity.PurgeExpiredActivityImages(ctx); err != nil || count != 1 {
		t.Fatalf("purge: %d %v", count, err)
	}
	if _, err := objects.Get(ctx, expiredKey); err == nil {
		t.Fatal("expired object survived purge")
	}
	send(t, app, "GET", images+"/"+imageID, "", cookies["outsider"]).want(t, 200, "")
	send(t, app, "POST", path+"/departments/complete", fmt.Sprintf(`{"note":"Fixed","evidenceImageIds":[%q]}`, completionID), cookies["one"]).want(t, 200, completionID)
	send(t, app, "GET", images+"/"+completionID, "", cookies["outsider"]).want(t, 200, "")
	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["one"]).want(t, 409, "ALREADY_COMPLETED")
	send(t, app, "POST", path+"/actions", `{"summary":"Post-completion handoff note"}`, cookies["one"]).want(t, 201, "Post-completion handoff note")
	const undoRoute = "/departments/undo-complete"
	const reason = `{"reason":"   Inspect again   "}`
	for _, query := range []string{"?myCompletion=all", "?group=resolved&myCompletion=pending", "?status=IN_PROGRESS,RESOLVED&myCompletion=completed"} {
		send(t, app, "GET", workspace+query, "", cookies["one"]).want(t, 400, "INVALID_REQUEST")
	}
	checkWorkspace("?myCompletion=completed", "reporter", 0, 0, 0)
	checkWorkspace("?myCompletion=pending", "one", 1, 0, 0)
	checkWorkspace("?myCompletion=completed", "one", 1, 0, 1)
	send(t, app, "GET", workspace+"?q=missing", "", cookies["one"]).want(t, 200, `"waitingOthersCount":1`)
	send(t, app, "POST", path+undoRoute, reason).want(t, 401, "UNAUTHENTICATED")
	send(t, app, "POST", path+undoRoute, reason, cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", path+undoRoute, reason, cookies["outsider"]).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", path+undoRoute, reason, cookies["reporter"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "POST", api+"/tickets/"+uuid.NewString()+undoRoute, reason, cookies["one"]).want(t, 404, "NOT_FOUND")
	for _, invalid := range []string{`{"reason":"  "}`, `{"reason":"a\u0000b"}`, fmt.Sprintf(`{"reason":%q}`, strings.Repeat("🔧", 2001))} {
		send(t, app, "POST", path+undoRoute, invalid, cookies["one"]).want(t, 422, "VALIDATION_ERROR")
	}
	send(t, app, "POST", path+undoRoute, `{"reason":"again","extra":true}`, cookies["one"]).want(t, 400, "INVALID_REQUEST")

	// Use a different member of the completing department.
	execute("UPDATE users SET department_id=? WHERE id=?", depts[0], ids["two"])
	beforeUndo := hook.enqueues.Load()
	undone := send(t, app, "POST", path+undoRoute, reason, cookies["two"])
	undone.want(t, 200, "Inspect again")
	updated := reviewJSON[tickets.DepartmentDetail](t, undone)
	if updated.Status != "IN_PROGRESS" || updated.MyAssignment.IsCompleted ||
		updated.MyAssignment.CompletedAt != nil || updated.MyAssignment.CompletionNote != nil ||
		hook.enqueues.Load() != beforeUndo {
		t.Fatalf("unexpected undo response or email enqueue: %s", undone.body)
	}
	var cleared bool
	if err := db.DB(ctx).Raw(`SELECT NOT is_completed AND completed_by IS NULL AND completed_at IS NULL
  AND completion_note IS NULL FROM ticket_department_assignments WHERE ticket_id=? AND department_id=?`,
		ticket, depts[0]).Scan(&cleared).Error; err != nil || !cleared {
		t.Fatalf("assignment was not fully cleared: %v", err)
	}
	var undoAudit int64
	if err := db.DB(ctx).Raw(`SELECT count(*) FROM audit_logs a JOIN public_activity_events e
  ON e.id::text=a.details->>'activityId' WHERE a.entity_id=? AND a.action='DEPARTMENT_COMPLETION_REVERTED'
  AND a.actor_type='USER' AND a.actor_user_id=? AND a.department_id=? AND a.details->>'reason'='Inspect again'
  AND a.details->>'previousCompletedBy'=? AND (a.details->>'previousCompletedAt')::timestamptz=?
  AND a.details->>'oldStatus'='IN_PROGRESS' AND a.details->>'newStatus'='IN_PROGRESS'
  AND a.details->'evidenceImageIds'='[]'::jsonb AND a.details->>'autoResolved'='false'
  AND e.type=a.action AND e.actor_id=a.actor_user_id AND e.actor_role='DEPARTMENT_STAFF'
  AND e.department_id=a.department_id AND e.summary='Inspect again' AND e.evidence_images='[]'::jsonb
  AND e.old_status IS NULL AND e.new_status IS NULL`, ticket, ids["two"], depts[0], ids["one"], now).
		Scan(&undoAudit).Error; err != nil || undoAudit != 1 {
		t.Fatalf("undo audit and public activity mismatch: %d, %v", undoAudit, err)
	}
	send(t, app, "POST", path+undoRoute, reason, cookies["one"]).want(t, 409, "NOT_COMPLETED")
	execute("UPDATE users SET department_id=? WHERE id=?", depts[1], ids["two"])
	send(t, app, "POST", path+"/departments/complete", `{"note":"Fixed again"}`, cookies["one"]).want(t, 200, "IN_PROGRESS")

	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["two"]).want(t, 200, `"autoResolved":true`)
	for _, query := range []string{"?group=resolved", "?group=resolved&q=Lighting", "?status=RESOLVED"} {
		checkWorkspace(query, "reporter", 0, 0, 0)
		checkWorkspace(query, "one", 0, 1, 1)
	}
	send(t, app, "GET", workspace+"/"+number, "", cookies["reporter"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")

	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["two"]).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "POST", path+undoRoute, reason, cookies["one"]).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "POST", path+"/actions", `{"summary":"Too late"}`, cookies["one"]).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "PUT", path+"/affected", "", cookies["one"]).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "DELETE", path+"/affected", "", cookies["one"]).want(t, 409, "TICKET_IS_FINAL")
	// The frozen clock ties the events. This UUID sorts before the generated completion UUIDs.
	execute(`UPDATE public_activity_events SET id='00000000-0000-0000-0000-000000000002'
		WHERE ticket_id=? AND type='DEPARTMENT_COMPLETION_REVERTED'`, ticket)
	publicDetail := send(t, app, "GET", public+"/tickets/"+number, "", cookies["outsider"])
	publicDetail.want(t, 200, "Fixed")
	reviewerURL := api + "/reviewer/tickets/"
	firstWorkspace := send(t, app, "GET", reviewerURL+number, "", cookies["outsider"])
	firstWorkspace.want(t, 200, completionID)
	for _, detail := range []struct {
		name   string
		result response
	}{
		{"public", publicDetail},
		{"reviewer", firstWorkspace},
	} {
		order := []string{}
		for _, event := range reviewJSON[tickets.TicketDetail](t, detail.result).PublicActivities {
			switch event.Type {
			case "DEPARTMENT_ACTION", "DEPARTMENT_COMPLETED", "DEPARTMENT_COMPLETION_REVERTED":
				if event.OldStatus != nil || event.NewStatus != nil {
					t.Fatalf("%s non-transition activity includes status: %+v", detail.name, event)
				}
			}
			if event.DepartmentID == nil || *event.DepartmentID != depts[0] {
				continue
			}
			switch event.Type {
			case "DEPARTMENT_COMPLETED", "DEPARTMENT_COMPLETION_REVERTED":
				if !event.CreatedAt.Equal(now) {
					t.Fatalf("%s activity did not share the frozen timestamp: %+v", detail.name, event)
				}
				order = append(order, string(event.Type)+": "+event.Summary)
			}
		}
		want := []string{
			"DEPARTMENT_COMPLETED: Fixed",
			"DEPARTMENT_COMPLETION_REVERTED: Inspect again",
			"DEPARTMENT_COMPLETED: Fixed again",
		}
		if !slices.Equal(order, want) {
			t.Fatalf("%s timeline order = %q, want %q", detail.name, order, want)
		}
	}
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
	const removalNumber = "TKT-2026-00003"
	removalRace := makeTicket(removalNumber, "IN_PROGRESS")
	gate = make(chan struct{})
	results = make(chan response, 2)
	wg.Go(func() {
		<-gate
		results <- send(t, app, "PUT", reviewerURL+removalRace+"/departments",
			fmt.Sprintf(`{"departmentIds":[%q]}`, depts[0]), cookies["outsider"])
	})
	wg.Go(func() {
		<-gate
		results <- send(t, app, "POST", api+"/tickets/"+removalRace+"/departments/complete",
			`{"note":"Repaired the fixture"}`, cookies["one"])
	})
	close(gate)
	wg.Wait()
	close(results)
	for result := range results {
		result.want(t, 200, "")
	}
	// Force an ID that would sort first under the old timestamp-and-ID ordering.
	execute("UPDATE public_activity_events SET id='00000000-0000-0000-0000-000000000001' WHERE ticket_id=? AND type='AUTO_RESOLVED'", removalRace)
	workspaceResult := send(t, app, "GET", reviewerURL+removalNumber, "", cookies["outsider"])
	workspaceResult.want(t, 200, "Repaired the fixture")
	resolution := reviewJSON[struct {
		Status, ResolutionSummary string
		PublicActivities          []struct{ Type string }
	}](t, workspaceResult)
	if resolution.Status != "RESOLVED" || !strings.Contains(resolution.ResolutionSummary, "Repaired the fixture") ||
		len(resolution.PublicActivities) != 3 || resolution.PublicActivities[2].Type != "AUTO_RESOLVED" {
		t.Fatalf("unexpected concurrent resolution: %+v", resolution)
	}
	for _, expected := range []struct {
		action, id, person string
		dept               int
	}{
		{"START_TICKET", ticket, "one", 0},
		{"RESUME_TICKET", race, "two", 1},
		{"DEPARTMENT_ACTION", ticket, "one", 0},
		{"DEPARTMENT_COMPLETED", ticket, "one", 0},
		{"AUTO_RESOLVED", ticket, "", -1},
	} {
		var entry struct {
			ActorType                 string
			ActorUserID, DepartmentID *string
			Roles, Details            []byte
			CreatedAt                 time.Time
		}
		q := db.DB(ctx).Table("audit_logs").Select("actor_type,actor_user_id,department_id,actor_roles AS roles,details,created_at").
			Where("entity_type='TICKET' AND entity_id=? AND action=?", expected.id, expected.action)
		if expected.action == "DEPARTMENT_ACTION" {
			q = q.Where("details->>'activityId'=?", actionActivityID)
		}
		if expected.person != "" {
			q = q.Where("actor_user_id=?", ids[expected.person])
		}
		if err := q.Take(&entry).Error; err != nil {
			t.Fatalf("audit %s: %v", expected.action, err)
		}
		if entry.CreatedAt.IsZero() {
			t.Fatalf("audit %s lacks timestamp", expected.action)
		}
		if expected.person == "" {
			if entry.ActorType != "SYSTEM" || entry.ActorUserID != nil || entry.DepartmentID != nil {
				t.Fatalf("incorrect system audit: %+v", entry)
			}
		} else if entry.ActorType != "USER" || entry.ActorUserID == nil || *entry.ActorUserID != ids[expected.person] ||
			entry.DepartmentID == nil || *entry.DepartmentID != depts[expected.dept] || !bytes.Contains(entry.Roles, []byte("DEPARTMENT_STAFF")) {
			t.Fatalf("incorrect actor audit for %s: %+v", expected.action, entry)
		}
		var details struct {
			ActivityID       string
			EvidenceImageIDs []string
			AutoResolved     bool
		}
		if err := json.Unmarshal(entry.Details, &details); err != nil || details.ActivityID == "" ||
			details.AutoResolved != (expected.person == "") {
			t.Fatalf("incorrect audit details for %s: %s (%v)", expected.action, entry.Details, err)
		}
		if expected.action == "DEPARTMENT_ACTION" && (len(details.EvidenceImageIDs) != 1 || details.EvidenceImageIDs[0] != imageID) {
			t.Fatalf("incorrect evidence audit: %+v", details)
		}
	}
	for _, id := range []string{ticket, race, removalRace} {
		var count int64
		err := db.DB(ctx).Table("public_activity_events").Where("ticket_id=? AND type='AUTO_RESOLVED' AND actor_role='SYSTEM' AND actor_id IS NULL", id).Count(&count).Error
		if err != nil || count != 1 {
			t.Fatalf("auto-resolution activity count: %d %v", count, err)
		}
	}

	waitingID := makeTicket("TKT-2026-00004", "IN_PROGRESS")
	waitingPath := api + "/tickets/" + waitingID
	send(t, app, "POST", waitingPath+"/departments/complete", `{}`, cookies["one"]).want(t, 200, "IN_PROGRESS")
	send(t, app, "POST", waitingPath+"/thread/request-info", "", cookies["two"]).want(t, 201, "SESSION_OPENED")
	beforeThread := send(t, app, "GET", waitingPath+"/thread", "", cookies["two"])
	beforeThread.want(t, 200, `"canPost":true`)
	send(t, app, "POST", waitingPath+undoRoute, reason, cookies["one"]).want(t, 200, `"status":"WAITING_INFORMATION"`)
	afterThread := send(t, app, "GET", waitingPath+"/thread", "", cookies["two"])
	afterThread.want(t, 200, `"canPost":true`)
	if !bytes.Equal(beforeThread.body, afterThread.body) {
		t.Fatal("undo changed the active private thread")
	}
	send(t, app, "PUT", reviewerURL+waitingID+"/departments",
		fmt.Sprintf(`{"departmentIds":[%q]}`, depts[0]), cookies["outsider"]).want(t, 200, `"status":"WAITING_INFORMATION"`)

	runTogether := func(first, second func() response) (response, response) {
		t.Helper()
		var a, b response
		var calls sync.WaitGroup
		ready := make(chan struct{})
		calls.Go(func() { <-ready; a = first() })
		calls.Go(func() { <-ready; b = second() })
		close(ready)
		calls.Wait()
		return a, b
	}
	raceID := makeTicket("TKT-2026-00005", "IN_PROGRESS")
	undoRacePath := api + "/tickets/" + raceID
	send(t, app, "POST", undoRacePath+"/departments/complete", `{}`, cookies["one"]).want(t, 200, "IN_PROGRESS")
	a, b := runTogether(
		func() response { return send(t, app, "POST", undoRacePath+undoRoute, reason, cookies["one"]) },
		func() response {
			return send(t, app, "POST", undoRacePath+"/departments/complete", `{}`, cookies["two"])
		},
	)
	b.want(t, 200, "")
	committed := reviewJSON[tickets.DepartmentDetail](t, send(t, app, "GET", workspace+"/TKT-2026-00005", "", cookies["one"]))

	minResolutionHooks := int32(2)
	if a.StatusCode == 409 {
		minResolutionHooks++
		a.want(t, 409, "TICKET_IS_FINAL")
		if committed.Status != "RESOLVED" || !committed.MyAssignment.IsCompleted {
			t.Fatalf("completion won without resolving: %+v", committed)
		}
	} else {
		a.want(t, 200, "")
		if committed.Status != "IN_PROGRESS" || committed.MyAssignment.IsCompleted || len(committed.Departments) != 2 {
			t.Fatalf("undo won with incorrect state: %+v", committed)
		}
		for _, assignment := range committed.Departments {
			if assignment.IsCompleted != (assignment.DepartmentID == depts[1]) {
				t.Fatalf("wrong completion after race: %+v", assignment)
			}
		}
	}

	doubleID := makeTicket("TKT-2026-00006", "IN_PROGRESS")
	doublePath := api + "/tickets/" + doubleID
	send(t, app, "POST", doublePath+"/departments/complete", `{}`, cookies["one"]).want(t, 200, "IN_PROGRESS")
	execute("UPDATE users SET department_id=? WHERE id=?", depts[0], ids["two"])
	a, b = runTogether(
		func() response { return send(t, app, "POST", doublePath+undoRoute, reason, cookies["one"]) },
		func() response { return send(t, app, "POST", doublePath+undoRoute, reason, cookies["two"]) },
	)

	if a.StatusCode == 409 {
		a, b = b, a
	}
	a.want(t, 200, "")
	b.want(t, 409, "NOT_COMPLETED")
	execute(`WITH inserted AS (
		INSERT INTO tickets(ticket_number,title,summary,status,severity,category_id,location_name,lat,lng,confirmed_by,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
		SELECT 'TKT-2026-' || lpad(n::text,5,'0'),'Map cap fixture','Map cap fixture','CONFIRMED','LOW',?,'Gate',13.85,100.56,?,0,0,0,0,0,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}'
		FROM generate_series(1000,1500) n RETURNING id
	)
	INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by)
	SELECT id,?,? FROM inserted`, categories[0], ids["one"], depts[0], ids["one"])
	for _, tc := range []struct {
		query     string
		want      int
		total     int64
		truncated bool
	}{
		{"", 500, 501, true}, {"&pageSize=25&page=21", 1, 501, false},
	} {
		res := send(t, app, "GET", public+"/tickets/map?q=Map+cap+fixture"+tc.query, "", cookies["outsider"])
		res.want(t, 200, "")
		got := reviewJSON[struct {
			Items      []json.RawMessage
			TotalItems int64
			Truncated  bool
		}](t, res)
		if len(got.Items) != tc.want || got.TotalItems != tc.total || got.Truncated != tc.truncated {
			t.Fatalf("map %q: got len=%d total=%d truncated=%v, want len=%d total=%d truncated=%v",
				tc.query, len(got.Items), got.TotalItems, got.Truncated, tc.want, tc.total, tc.truncated)
		}
	}

	execute("UPDATE users SET is_active=false WHERE id=?", ids["reporter"])
	send(t, app, "GET", public+"/users/renamedreporter", "", cookies["outsider"]).want(t, 200, rpt)

	if err := service.Wait(ctx); err != nil || (hook.calls.Load() < minResolutionHooks || hook.calls.Load() > minResolutionHooks+1) {
		t.Fatalf("expected one hook per resolution: %d, %v", hook.calls.Load(), err)
	}
}
