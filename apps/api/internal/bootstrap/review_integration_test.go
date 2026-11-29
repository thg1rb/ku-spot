package bootstrap

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func TestReviewMigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	verify := func(want int64) {
		t.Helper()
		var count int64
		err := db.DB(t.Context()).Raw(`SELECT count(*) FROM pg_constraint
			WHERE conrelid = 'reports'::regclass AND conname IN ('reports_ticket_id_fkey','reports_requested_target_ticket_id_fkey')`).Scan(&count).Error
		if err != nil || count != want {
			t.Fatalf("report ticket foreign keys = %d, want %d: %v", count, want, err)
		}
		for _, table := range []string{"tickets", "ticket_department_assignments", "public_activity_events"} {
			if db.DB(t.Context()).Migrator().HasTable(table) != (want > 0) {
				t.Fatalf("unexpected table presence: %s", table)
			}
		}
	}
	verify(2)
	for _, direction := range []string{"down", "up"} {
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
		cmd := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations", direction)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		output, err := cmd.CombinedOutput()
		cancel()
		if err != nil {
			t.Fatalf("goose %s: %v\n%s", direction, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
		}
		if direction == "down" {
			verify(0)
		} else {
			verify(2)
		}
	}
}

func TestReviewerTriagePostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	clock := func() time.Time { return time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC) }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "dual": account("dual@ku.th", "dual"),
		"reviewer": account("reviewer@ku.th", "reviewer"), "admin": account("admin@ku.th", "admin"),
	}}, clock)
	recorder := &failingReportAudit{recorder: audit}
	if _, _, err := registerReports(app, db, auth, storage.NewMemory(), reportLocations{master}, recorder, nil, nil, clock); err != nil {
		t.Fatal(err)
	}
	_, owner := login(t, app, "owner", "/")
	_, dual := login(t, app, "dual", "/")
	_, reviewer := login(t, app, "reviewer", "/")
	_, admin := login(t, app, "admin", "/")
	dualID, _ := me(t, app, dual)
	reviewerID, _ := me(t, app, reviewer)
	execute := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	execute("INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER'), (?, 'REVIEWER')", dualID, reviewerID)
	var categories, departments []string
	if err := db.DB(ctx).Table("categories").Order("id").Pluck("id", &categories).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Table("departments").Order("id").Pluck("id", &departments).Error; err != nil {
		t.Fatal(err)
	}
	const api = "/api/v1"
	const workspace = api + "/reviewer"
	const reports = api + "/reports"
	const fields = `"title":"Dark walkway","description":"No light","locationName":"Gate","lat":13.85,"lng":100.56`
	queue := workspace + "/queue"
	send(t, app, "GET", queue, "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", queue, "", admin).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "GET", queue, "", owner).want(t, 403, "FORBIDDEN")
	var pngBytes bytes.Buffer
	if err := png.Encode(&pngBytes, image.NewNRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	upload := func(cookie *http.Cookie) string {
		t.Helper()
		res := mediaUpload(t, app, cookie, origin, pngBytes.Bytes())
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}
	submit := func(cookie *http.Cookie, imageID string, hint *string) response {
		t.Helper()
		hintBody := ""
		if hint != nil {
			hintBody = fmt.Sprintf(`,"requestedTargetTicketId":%q`, *hint)
		}
		return send(t, app, "POST", reports, fmt.Sprintf(`{%s,"imageIds":[%q]%s}`, fields, imageID, hintBody), cookie)
	}
	confirm := func(id, action, payload string, cookie *http.Cookie) response {
		t.Helper()
		return send(t, app, "POST", workspace+"/reports/"+id+"/"+action, payload, cookie)
	}
	newPayload := func(version int, selected ...string) string {
		ids, _ := json.Marshal(selected)
		return fmt.Sprintf(`{"expectedVersion":%d,"title":"Verified light","summary":"Lighting failed","categoryId":%q,"severity":"HIGH","departmentIds":%s}`,
			version, categories[0], ids)
	}
	imageID := upload(dual)
	first := readReport(t, submit(dual, imageID, nil), 201, "PENDING_REVIEW")
	blocked := send(t, app, "GET", queue+"?reviewability=blocked&aiStatus=NOT_RUN&q=walkway", "", dual)
	blocked.want(t, 200, `"isSelfReported":true`)
	q := reviewJSON[review.QueueResult](t, blocked)
	if q.Counts.PendingCount != 1 || q.Counts.ReviewableCount != 0 || len(q.Items) != 1 || len(q.Items[0].Images) != 1 || q.Items[0].Title != "Dark walkway" || strings.Contains(string(blocked.body), "@ku.th") {
		t.Fatalf("unexpected queue projection: %s", blocked.body)
	}
	send(t, app, "GET", queue+"?aiStatus=PENDING", "", reviewer).want(t, 200, `"items":[]`)
	confirm(first.ID, "confirm-new", newPayload(1, departments[0]), dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "PATCH", reports+"/"+first.ID, "{"+fields+"}", dual).want(t, 200, `"version":2`)
	stale := confirm(first.ID, "confirm-new", newPayload(1, departments[0]), reviewer)
	stale.want(t, 409, "STALE_REPORT_VERSION")
	details := reviewJSON[struct {
		Error struct{ Details map[string]int }
	}](t, stale).Error.Details
	if details["expectedVersion"] != 1 || details["currentVersion"] != 2 {
		t.Fatalf("unexpected stale-version details: %v", details)
	}
	confirm(first.ID, "confirm-new", newPayload(2), reviewer).want(t, 422, "DEPARTMENT_REQUIRED")
	recorder.fail = true
	confirm(first.ID, "confirm-new", newPayload(2, departments[0], departments[1]), reviewer).want(t, 500, "INTERNAL_ERROR")
	recorder.fail = false
	send(t, app, "GET", reports+"/"+first.ID, "", dual).want(t, 200, "PENDING_REVIEW")
	send(t, app, "GET", workspace+"/tickets", "", reviewer).want(t, 200, `"items":[]`)
	created := confirm(first.ID, "confirm-new", newPayload(2, departments[0], departments[1]), reviewer)
	created.want(t, 201, "TKT-2026-00001")
	target := reviewJSON[review.ConfirmResult](t, created)
	ticketPath := workspace + "/tickets/" + target.TicketNumber
	send(t, app, "GET", api+"/media/report-images/"+imageID, "").want(t, 200, "PNG")
	send(t, app, "GET", reports+"/"+first.ID, "", dual).want(t, 200, `"ticketNumber":"TKT-2026-00001"`)
	send(t, app, "GET", api+"/my-reports", "", dual).want(t, 200, `"ticketNumber":"TKT-2026-00001"`)
	send(t, app, "GET", workspace+"/tickets?q=Verified&status=CONFIRMED&severity=HIGH", "", dual).want(t, 200, `"isSelfReported":true`)

	nextImage := upload(owner)
	missing := uuid.NewString()
	submit(owner, nextImage, &missing).want(t, 404, "NOT_FOUND")
	second := readReport(t, submit(owner, nextImage, &target.TicketID), 201, "PENDING_REVIEW")
	send(t, app, "GET", queue, "", reviewer).want(t, 200, `"requestedTargetTicketNumber":"TKT-2026-00001"`)
	attach := fmt.Sprintf(`{"expectedVersion":1,"targetTicketId":%q,"categoryId":%q,"severity":"LOW","departmentIds":[%q]}`,
		target.TicketID, categories[1], departments[2])
	confirm(second.ID, "confirm-existing", attach, dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	confirm(second.ID, "confirm-existing", attach, reviewer).want(t, 200, target.TicketNumber)
	got := send(t, app, "GET", ticketPath, "", reviewer)
	got.want(t, 200, "TICKET_CONFIRMED")
	ticket := reviewJSON[review.TicketDetail](t, got)
	if ticket.Title != "Verified light" || ticket.Summary != "Lighting failed" || ticket.CategoryID != categories[0] ||
		ticket.Severity != "HIGH" || len(ticket.Departments) != 2 || ticket.ReevaluationRevision != 1 ||
		len(ticket.Reports) != 2 || ticket.ConfirmedReportCount != 2 || len(ticket.PublicActivities) != 2 || ticket.ThumbnailURL == nil {
		t.Fatalf("unexpected ticket after attaching report: %s", got.body)
	}
	correction := `{"reportTitle":"Updated title","description":"Updated detail","location":{"locationName":"Gate","lat":13.85,"lng":100.56}}`
	correctionPath := workspace + "/reports/" + second.ID + "/correction"
	send(t, app, "PATCH", correctionPath, correction, dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "PATCH", correctionPath, correction, reviewer).want(t, 200, `"version":2`)
	send(t, app, "GET", ticketPath, "", reviewer).want(t, 200, `"reevaluationRevision":2`)

	reject := readReport(t, submit(dual, upload(dual), nil), 201, "PENDING_REVIEW")
	confirm(reject.ID, "reject", `{"expectedVersion":1,"reason":" "}`, reviewer).want(t, 422, "REJECTION_REASON_REQUIRED")
	confirm(reject.ID, "reject", `{"expectedVersion":1,"reason":"outside scope"}`, dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	confirm(reject.ID, "reject", `{"expectedVersion":2,"reason":"outside scope"}`, reviewer).want(t, 409, "STALE_REPORT_VERSION")
	confirm(reject.ID, "reject", `{"expectedVersion":1,"reason":"outside scope"}`, reviewer).want(t, 200, "REJECTED")
	send(t, app, "GET", reports+"/"+reject.ID, "", dual).want(t, 200, `"ticketId":null`)

	replacePath := workspace + "/tickets/" + target.TicketID + "/departments"
	replace := func(depts ...string) string {
		body, _ := json.Marshal(map[string][]string{"departmentIds": depts})
		return string(body)
	}
	execute("UPDATE ticket_department_assignments SET is_completed=true, completed_by=?, completed_at=now(), completion_note='verified' WHERE ticket_id=? AND department_id=?",
		reviewerID, target.TicketID, departments[0])
	execute("UPDATE departments SET is_active=false WHERE id=?", departments[0])
	send(t, app, "PUT", replacePath, replace(departments[0]), dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "PUT", replacePath, replace(departments[0], departments[2]), reviewer).want(t, 200, "CONFIRMED")
	got = send(t, app, "GET", ticketPath, "", reviewer)
	got.want(t, 200, "DEPARTMENT_ADDED")
	got.want(t, 200, "DEPARTMENT_REMOVED")
	ticket = reviewJSON[review.TicketDetail](t, got)
	if len(ticket.Departments) != 2 || !ticket.Departments[0].IsCompleted || ticket.Departments[0].CompletionNote == nil ||
		*ticket.Departments[0].CompletionNote != "verified" || ticket.Departments[0].CompletedBy == nil ||
		*ticket.Departments[0].CompletedBy != reviewerID || ticket.Departments[1].IsCompleted {
		t.Fatalf("completion metadata did not survive replacement: %s", got.body)
	}
	execute("UPDATE tickets SET status='WAITING_INFORMATION' WHERE id=?", target.TicketID)
	start := make(chan struct{})
	results := make(chan response, 2)
	for range 2 {
		go func() {
			<-start
			results <- send(t, app, "PUT", replacePath, replace(departments[0]), reviewer)
		}()
	}
	close(start)
	a, b := <-results, <-results
	if b.StatusCode == 200 {
		a, b = b, a
	}
	a.want(t, 200, "RESOLVED")
	b.want(t, 409, "TICKET_IS_FINAL")
	if reviewJSON[review.DepartmentResult](t, a).ResolvedAt == nil {
		t.Fatal("auto resolution did not set resolvedAt")
	}
	var autoCount int64
	err := db.DB(ctx).Table("public_activity_events").Where("ticket_id=? AND type='AUTO_RESOLVED' AND actor_role='SYSTEM' AND actor_id IS NULL", target.TicketID).Count(&autoCount).Error
	if err != nil || autoCount != 1 {
		t.Fatalf("auto resolution event count = %d: %v", autoCount, err)
	}
	for _, expectation := range []struct{ id, action string }{
		{first.ID, "CONFIRM_NEW"}, {target.TicketID, "CREATE"}, {second.ID, "CONFIRM_EXISTING"}, {reject.ID, "REJECT"},
		{second.ID, "CORRECT_CONFIRMED"}, {target.TicketID, "AUTO_RESOLVED"},
	} {
		var count int64
		err := db.DB(ctx).Table("audit_logs").Where("entity_id=? AND action=?", expectation.id, expectation.action).Count(&count).Error
		if err != nil || count != 1 {
			t.Fatalf("%s audit count = %d: %v", expectation.action, count, err)
		}
	}
	send(t, app, "PATCH", correctionPath, correction, reviewer).want(t, 409, "TICKET_IS_FINAL")
	lateImage := upload(owner)
	submit(owner, lateImage, &target.TicketID).want(t, 409, "TICKET_IS_FINAL")
	draft := readReport(t, send(t, app, "POST", reports+"/drafts", fmt.Sprintf(`{%s,"imageIds":[%q]}`, fields, lateImage), owner), 201, "DRAFT")
	send(t, app, "POST", reports+"/"+draft.ID+"/submit", fmt.Sprintf(`{"requestedTargetTicketId":%q}`, target.TicketID), owner).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "POST", reports+"/"+draft.ID+"/submit", "{}", owner).want(t, 200, "PENDING_REVIEW")
	confirm(draft.ID, "confirm-existing", attach, reviewer).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "GET", workspace+"/tickets", "", reviewer).want(t, 200, `"items":[]`)
	send(t, app, "GET", workspace+"/tickets?status=RESOLVED", "", reviewer).want(t, 200, target.TicketNumber)
}

func reviewJSON[T any](t *testing.T, result response) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(result.body, &value); err != nil {
		t.Fatalf("decode reviewer response: %v: %s", err, result.body)
	}
	return value
}
