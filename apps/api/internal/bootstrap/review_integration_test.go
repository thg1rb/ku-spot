package bootstrap

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	auditDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	notification "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	reportDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/adapters/outbound/postgres"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	reportDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	reviewDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/adapters/outbound/postgres"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type reviewAuditGate struct {
	*failingReportAudit
	onConfirm func()
}

func (a *reviewAuditGate) Record(ctx context.Context, entry auditDomain.Entry) error {
	if entry.Action == "CONFIRM_NEW" && a.onConfirm != nil {
		a.onConfirm()
	}
	return a.failingReportAudit.Record(ctx, entry)
}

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
	for _, args := range [][]string{{"down-to", "20261129060000"}, {"up"}} {
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
		cmd := exec.CommandContext(ctx, "go", append([]string{"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations"}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		output, err := cmd.CombinedOutput()
		cancel()
		if err != nil {
			t.Fatalf("goose %v: %v\n%s", args, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
		}
		if args[0] == "down-to" {
			verify(0)
		} else {
			verify(2)
		}
	}
}

func TestReviewerTriagePostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	clock := func() time.Time { return time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC) }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "dual": account("dual@ku.th", "dual"),
		"reviewer": account("reviewer@ku.th", "reviewer"), "admin": account("admin@ku.th", "admin"),
		"staff": account("staff@ku.th", "staff"),
	}}, clock)
	recorder := &reviewAuditGate{failingReportAudit: &failingReportAudit{recorder: audit}}
	notify := notifications.New(notificationDB.Repository{DB: db}, failingEmail{}, origin)
	base, cancel := context.WithCancel(context.Background())
	notify.SetBaseContext(base)
	t.Cleanup(func() {
		cancel()
		ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if err := notify.Wait(ctx); err != nil {
			t.Error(err)
		}
	})
	objects := storage.NewMemory()
	_, _, reviewService, err := registerReports(app, db, auth, objects, master, recorder, nil, nil, nil, clock, emailHooks{notify})
	if err != nil {
		t.Fatal(err)
	}
	purger := testThreadPurger(t, db, objects, audit)
	reviewService.SetThreadPurger(purger)
	registerTicketOperations(app, db, auth, objects, audit, nil, clock)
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
	execute("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER'), (?, 'REVIEWER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", dualID, reviewerID)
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
		return fmt.Sprintf(`{"expectedVersion":%d,"title":"Verified light","summary":"Lighting failed","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":%s}`,
			version, categories[0], ids)
	}
	imageID := upload(dual)
	first := readReport(t, submit(dual, imageID, nil), 201, "PENDING_REVIEW")
	for _, query := range []string{"", "?q=walkway", "?aiStatus=NOT_RUN&q=walkway"} {
		res := send(t, app, "GET", queue+query, "", dual)
		res.want(t, 200, `"items":[]`)
		q := reviewJSON[review.QueueResult](t, res)
		if q.Counts.PendingCount != 0 || q.Counts.ReviewableCount != 0 || q.Pagination.TotalItems != 0 || q.Pagination.TotalPages != 0 {
			t.Fatalf("self report inflated queue: %s", res.body)
		}
	}
	ownLookup := queue + "?reportNumber=" + *first.ReportNumber
	for _, options := range []string{"", "&q=nomatch&aiStatus=COMPLETED&page=2"} {
		denied := send(t, app, "GET", ownLookup+options, "", dual)
		denied.want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
		for _, unwanted := range []string{"Dark walkway", "No light", `"latestAiRun"`, `"items"`} {
			if strings.Contains(string(denied.body), unwanted) {
				t.Fatalf("denied workspace leaked data: %s", denied.body)
			}
		}
	}
	send(t, app, "GET", reports+"/"+first.ID, "", dual).want(t, 200, "No light")
	send(t, app, "GET", queue+"?reportNumber=RPT-2026-99999", "", dual).want(t, 200, `"items":[]`)
	eligible := send(t, app, "GET", ownLookup, "", reviewer)
	eligible.want(t, 200, "")
	q := reviewJSON[review.QueueResult](t, eligible)
	if q.Counts.PendingCount != 1 || q.Counts.ReviewableCount != 1 ||
		q.Pagination.TotalItems != 1 || q.Pagination.TotalPages != 1 || len(q.Items) != 1 ||
		q.Items[0].IsSelfReported || len(q.Items[0].Images) != 1 ||
		q.Items[0].Title != "Dark walkway" || strings.Contains(string(eligible.body), "@ku.th") {
		t.Fatalf("unexpected queue projection: %s", eligible.body)
	}
	confirm(first.ID, "reject", `{"expectedVersion":1,"reason":"outside scope"}`, dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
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
	execute("UPDATE categories SET is_active=false WHERE id=?", categories[0])
	confirm(first.ID, "confirm-new", newPayload(2, departments[0]), reviewer).want(t, 422, "CATEGORY_UNAVAILABLE")
	execute("UPDATE categories SET is_active=true WHERE id=?", categories[0])
	execute("UPDATE departments SET is_active=false WHERE id=?", departments[1])
	confirm(first.ID, "confirm-new", newPayload(2, departments[1]), reviewer).want(t, 422, "DEPARTMENT_UNAVAILABLE")
	execute("UPDATE departments SET is_active=true WHERE id=?", departments[1])
	recorder.fail = true
	confirm(first.ID, "confirm-new", newPayload(2, departments[0], departments[1]), reviewer).want(t, 500, "INTERNAL_ERROR")
	recorder.fail = false
	send(t, app, "GET", reports+"/"+first.ID, "", dual).want(t, 200, "PENDING_REVIEW")
	send(t, app, "GET", workspace+"/tickets", "", reviewer).want(t, 200, `"items":[]`)
	created := confirm(first.ID, "confirm-new", newPayload(2, departments[0], departments[1]), reviewer)
	created.want(t, 201, "TKT-2026-00001")
	target := reviewJSON[review.ConfirmResult](t, created)
	ticketPath := workspace + "/tickets/" + target.TicketNumber
	t.Run("shared advisory ticket lookup", func(t *testing.T) {
		repo := ticketDB.New(db)
		lockCtx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		defer cancel()
		err := db.WithTx(lockCtx, func(tx context.Context) error {
			if _, err := repo.LockStatusForShare(tx, target.TicketID); err != nil {
				return err
			}
			// Start the second transaction from the root context so the first share lock stays held.
			return db.WithTx(lockCtx, func(other context.Context) error {
				_, err := repo.LockStatusForShare(other, target.TicketID)
				return err
			})
		})
		if err != nil {
			t.Fatalf("parallel share lock blocked: %v", err)
		}
	})
	confirm(first.ID, "confirm-new", newPayload(2, departments[0]), reviewer).want(t, 409, "TRANSITION_FORBIDDEN")
	confirm(first.ID, "reject", `{"expectedVersion":2,"reason":"confirmed"}`, reviewer).want(t, 409, "TRANSITION_FORBIDDEN")
	categoryName := send(t, app, "GET", ticketPath, "", reviewer)
	categoryName.want(t, 200, "categoryName")
	originalCategory := reviewJSON[review.TicketDetail](t, categoryName).CategoryName
	if originalCategory == "" {
		t.Fatal("category name is empty")
	}
	execute("UPDATE categories SET is_active=false WHERE id=?", categories[0])
	for _, path := range []string{ticketPath, workspace + "/tickets"} {
		projection := send(t, app, "GET", path, "", reviewer)
		projection.want(t, 200, `"categoryName":`+fmt.Sprintf("%q", originalCategory))
		for _, forbidden := range []string{`"email"`, `"realName"`, "@ku.th"} {
			if strings.Contains(string(projection.body), forbidden) {
				t.Fatalf("identity leaked in %s: %s", path, projection.body)
			}
		}
	}
	send(t, app, "GET", api+"/media/report-images/"+imageID, "", owner).want(t, 200, "PNG")
	send(t, app, "GET", reports+"/"+first.ID, "", dual).want(t, 200, `"ticketNumber":"TKT-2026-00001"`)
	send(t, app, "GET", api+"/my-reports", "", dual).want(t, 200, `"ticketNumber":"TKT-2026-00001"`)
	for _, query := range []string{"", "?status=CONFIRMED&severity=HIGH", "?q=Verified", "?q=@dual", "?ids=" + target.TicketID} {
		res := send(t, app, "GET", workspace+"/tickets"+query, "", dual)
		res.want(t, 200, `"items":[]`)
		list := reviewJSON[pagination.Result[review.TicketSummary]](t, res)
		if list.Pagination.TotalItems != 0 || list.Pagination.TotalPages != 0 {
			t.Fatalf("self ticket inflated list: %s", res.body)
		}
	}
	deniedTicket := send(t, app, "GET", ticketPath, "", dual)
	deniedTicket.want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	for _, unwanted := range []string{"Verified light", `"reports"`, `"departments"`} {
		if strings.Contains(string(deniedTicket.body), unwanted) {
			t.Fatalf("denied workspace leaked data: %s", deniedTicket.body)
		}
	}
	send(t, app, "GET", api+"/campus/tickets/"+target.TicketNumber, "", dual).want(t, 200, "Verified light")
	send(t, app, "GET", workspace+"/tickets/TKT-2026-99999", "", dual).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", ownLookup, "", dual).want(t, 200, `"items":[]`)
	send(t, app, "GET", queue, "", dual).want(t, 200, `"activeTicketCount":0`)
	execute("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES (?,?)", target.TicketID, reviewerID)
	res := send(t, app, "GET", workspace+"/tickets?ids="+target.TicketID, "", reviewer)
	res.want(t, 200, target.TicketNumber)
	list := reviewJSON[pagination.Result[review.TicketSummary]](t, res)
	if list.Pagination.TotalItems != 1 || list.Pagination.TotalPages != 1 || len(list.Items) != 1 || list.Items[0].IsSelfReported {
		t.Fatalf("affected-only ticket lost eligibility: %s", res.body)
	}
	send(t, app, "GET", queue, "", reviewer).want(t, 200, `"activeTicketCount":1`)
	execute("DELETE FROM ticket_affected_users WHERE ticket_id=? AND user_id=?", target.TicketID, reviewerID)

	nextImage := upload(owner)
	missing := uuid.NewString()
	submit(owner, nextImage, &missing).want(t, 404, "NOT_FOUND")
	second := readReport(t, submit(owner, nextImage, &target.TicketID), 201, "PENDING_REVIEW")
	hinted := send(t, app, "GET", queue, "", dual)
	hinted.want(t, 200, `"requestedTargetTicketNumber":"TKT-2026-00001"`)
	hintQueue := reviewJSON[review.QueueResult](t, hinted)
	if len(hintQueue.Items) != 1 || hintQueue.Items[0].ID != second.ID || hintQueue.Items[0].IsSelfReported ||
		hintQueue.Counts.PendingCount != 1 || hintQueue.Counts.ReviewableCount != 1 {
		t.Fatalf("advisory target changed report eligibility: %s", hinted.body)
	}
	send(t, app, "GET", queue+"?reportNumber="+*second.ReportNumber, "", dual).want(t, 200, target.TicketNumber)
	attach := fmt.Sprintf(`{"expectedVersion":1,"targetTicketId":%q,"categoryId":%q,"severityFactors":{"safetyRisk":0,"operationalImpact":0,"affectedScope":0,"urgency":0},"departmentIds":[%q]}`,
		target.TicketID, categories[1], departments[2])
	confirm(second.ID, "confirm-existing", attach, dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "POST", reports+"/drafts", fmt.Sprintf(`{"requestedTargetTicketId":%q}`, target.TicketID), owner).want(t, 400, "INVALID_REQUEST")
	send(t, app, "PATCH", reports+"/"+second.ID, fmt.Sprintf(`{"requestedTargetTicketId":%q}`, target.TicketID), owner).want(t, 400, "INVALID_REQUEST")
	selfPending := readReport(t, submit(reviewer, upload(reviewer), nil), 201, "PENDING_REVIEW")
	confirm(selfPending.ID, "confirm-existing", attach, reviewer).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	execute("UPDATE categories SET is_active=false WHERE id=?", categories[1])
	confirm(second.ID, "confirm-existing", attach, reviewer).want(t, 422, "CATEGORY_UNAVAILABLE")
	execute("UPDATE categories SET is_active=true WHERE id=?", categories[1])
	execute("UPDATE departments SET is_active=false WHERE id=?", departments[2])
	confirm(second.ID, "confirm-existing", attach, reviewer).want(t, 422, "DEPARTMENT_UNAVAILABLE")
	execute("UPDATE departments SET is_active=true WHERE id=?", departments[2])
	assertSeverityWriteValidation(t, app, reviewer, second.ID, target.TicketID, categories[0], departments[0])
	confirm(second.ID, "confirm-existing", attach, reviewer).want(t, 200, target.TicketNumber)
	got := send(t, app, "GET", ticketPath, "", reviewer)
	got.want(t, 200, "TICKET_CONFIRMED")
	ticket := reviewJSON[review.TicketDetail](t, got)
	if ticket.Title != "Verified light" || ticket.Summary != "Lighting failed" || ticket.CategoryID != categories[0] ||
		ticket.Severity != "HIGH" || ticket.SeverityAssessment.SeverityDetails != bootstrapSeverityDetails("HIGH") || len(ticket.Departments) != 2 || ticket.ReevaluationRevision != 1 ||
		len(ticket.Reports) != 2 || ticket.ConfirmedReportCount != 2 || len(ticket.PublicActivities) != 2 || ticket.ThumbnailURL == nil {
		t.Fatalf("unexpected ticket after attaching report: %s", got.body)
	}
	linkedReport := func(detail review.TicketDetail) review.ReportEntry {
		t.Helper()
		for _, entry := range detail.Reports {
			if entry.ID == second.ID {
				return entry
			}
		}
		t.Fatal("attached report missing from reviewer ticket")
		return review.ReportEntry{}
	}
	before := linkedReport(ticket)
	correctionPath := workspace + "/reports/" + second.ID + "/correction"
	changedContent := `{"title":"Changed title","reportTitle":"Changed display title","description":"Changed detail","location":{"locationName":"Elsewhere","detailNote":"Different entrance","lat":13.84,"lng":100.57}}`
	send(t, app, "PATCH", correctionPath, changedContent, reviewer).want(t, 404, "NOT_FOUND")
	afterResponse := send(t, app, "GET", ticketPath, "", reviewer)
	afterResponse.want(t, 200, `"reevaluationRevision":1`)
	after := linkedReport(reviewJSON[review.TicketDetail](t, afterResponse))
	if before.Title != after.Title || !reflect.DeepEqual(before.AIGeneratedTitle, after.AIGeneratedTitle) ||
		before.Description != after.Description || !reflect.DeepEqual(before.Location, after.Location) ||
		before.Version != after.Version {
		t.Fatalf("retired route changed the Confirmed Report: before %+v, after %+v", before, after)
	}

	reject := readReport(t, submit(dual, upload(dual), nil), 201, "PENDING_REVIEW")
	confirm(reject.ID, "reject", `{"expectedVersion":1,"reason":" "}`, reviewer).want(t, 422, "REJECTION_REASON_REQUIRED")
	confirm(reject.ID, "reject", fmt.Sprintf(`{"expectedVersion":1,"reason":%q}`, strings.Repeat("ก", 1001)), reviewer).want(t, 422, "VALIDATION_ERROR")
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
	execute("UPDATE departments SET is_active=false WHERE id IN ?", []string{departments[0], departments[3]})
	send(t, app, "PUT", replacePath, `{"departmentIds":[]}`, reviewer).want(t, 422, "DEPARTMENT_REQUIRED")
	send(t, app, "PUT", replacePath, replace(departments[0], departments[3]), reviewer).want(t, 422, "DEPARTMENT_UNAVAILABLE")
	noOpTime := clock().Add(-time.Hour)
	execute("UPDATE tickets SET updated_at=? WHERE id=?", noOpTime, target.TicketID)
	send(t, app, "PUT", replacePath, replace(departments[1], departments[0]), reviewer).want(t, 200, "CONFIRMED")
	var updatedAt time.Time
	if err := db.DB(ctx).Table("tickets").Select("updated_at").Where("id=?", target.TicketID).Scan(&updatedAt).Error; err != nil || !updatedAt.Equal(noOpTime) {
		t.Fatalf("department no-op changed updated_at: %v %v", updatedAt, err)
	}
	send(t, app, "PUT", replacePath, replace(departments[0]), dual).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "PUT", replacePath, replace(departments[0], departments[2]), reviewer).want(t, 200, "CONFIRMED")
	got = send(t, app, "GET", ticketPath, "", reviewer)
	got.want(t, 200, "DEPARTMENT_ADDED")
	got.want(t, 200, "DEPARTMENT_REMOVED")
	ticket = reviewJSON[review.TicketDetail](t, got)
	if len(ticket.Departments) != 2 || strings.ToLower(ticket.Departments[0].Name) > strings.ToLower(ticket.Departments[1].Name) {
		t.Fatalf("unexpected department ordering: %s", got.body)
	}
	for _, assignment := range ticket.Departments {
		if assignment.DepartmentID == departments[0] {
			if !assignment.IsCompleted || assignment.CompletionNote == nil || *assignment.CompletionNote != "verified" ||
				assignment.CompletedBy == nil || *assignment.CompletedBy != reviewerID {
				t.Fatalf("completion metadata did not survive replacement: %+v", assignment)
			}
		} else if assignment.IsCompleted {
			t.Fatalf("new assignment is completed: %+v", assignment)
		}
	}
	for _, event := range ticket.PublicActivities {
		if event.DepartmentID != nil && (event.DepartmentName == nil || *event.DepartmentName == "") {
			t.Fatalf("missing department name: %+v", event)
		}
	}
	type auditPayload struct{ Details, Roles string }
	getAudit := func(id, action string) auditPayload {
		t.Helper()
		var row auditPayload
		err := db.DB(ctx).Table("audit_logs").Select("details::text AS details, actor_roles::text AS roles").
			Where("entity_id=? AND action=?", id, action).Order("created_at, id").Take(&row).Error
		if err != nil {
			t.Fatal(err)
		}
		return row
	}
	replacementAudit := getAudit(target.TicketID, "UPDATE_DEPARTMENTS")
	var diff map[string][]string
	if err := json.Unmarshal([]byte(replacementAudit.Details), &diff); err != nil {
		t.Fatal(err)
	}
	for key, expected := range map[string][]string{
		"before": {departments[0], departments[1]}, "after": {departments[0], departments[2]},
		"added": {departments[2]}, "removed": {departments[1]},
	} {
		slices.Sort(diff[key])
		slices.Sort(expected)
		if !slices.Equal(diff[key], expected) {
			t.Fatalf("unexpected %s in audit: %+v", key, diff)
		}
	}
	if !strings.Contains(replacementAudit.Roles, "REVIEWER") || !strings.Contains(replacementAudit.Roles, "REPORTER") {
		t.Fatalf("missing actor roles: %s", replacementAudit.Roles)
	}
	var updateAudits int64
	if err := db.DB(ctx).Table("audit_logs").Where("entity_id=? AND action='UPDATE_DEPARTMENTS'", target.TicketID).Count(&updateAudits).Error; err != nil || updateAudits != 1 {
		t.Fatalf("no-op generated an audit: %d %v", updateAudits, err)
	}

	execute("UPDATE ticket_department_assignments SET completion_note='Repaired entrance' WHERE ticket_id=? AND department_id=?", target.TicketID, departments[0])
	execute("UPDATE tickets SET status='WAITING_INFORMATION' WHERE id=?", target.TicketID)
	address := reviewLiveListener(t, app, auth, reviewService, db)
	_, staffSession := login(t, app, "staff", "/")
	staffID, _ := me(t, app, staffSession)
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec("UPDATE users SET department_id=? WHERE id=?", departments[2], staffID).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec("INSERT INTO user_roles(user_id,role) VALUES (?,'DEPARTMENT_STAFF')", staffID).Error
	}); err != nil {
		t.Fatal(err)
	}
	view := reviewLiveStream(ctx, t, address, target.TicketID, dual)
	staffView := reviewLiveStream(ctx, t, address, target.TicketID, staffSession)
	targetKeys := seedThreadRetention(t, db, objects, target.TicketID, dualID)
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
	wantLiveTerminal(t, view, `"ticketStatus":"RESOLVED"`)
	wantLiveTerminal(t, staffView, "event: access.revoked")
	assertThreadRetention(t, db, purger, objects, target.TicketID, targetKeys, true)
	b.want(t, 409, "TICKET_IS_FINAL")
	if reviewJSON[review.DepartmentResult](t, a).ResolvedAt == nil {
		t.Fatal("auto resolution did not set resolvedAt")
	}
	workspaceResult := send(t, app, "GET", workspace+"/tickets/"+target.TicketNumber, "", reviewer)
	workspaceResult.want(t, 200, `"status":"RESOLVED"`)
	detail := reviewJSON[review.TicketDetail](t, workspaceResult)
	if detail.ResolutionSummary == nil || !strings.HasSuffix(*detail.ResolutionSummary, ": Repaired entrance") {
		t.Fatalf("reviewer resolution summary: %+v", detail)
	}
	ownerID, _ := me(t, app, owner)
	for _, expectation := range []struct {
		event, reportID, recipient, fragment, key, value string
	}{
		{"CONFIRMED_NEW_TICKET", first.ID, dualID, "", "ticketTitle", "Verified light"},
		{"CONFIRMED_EXISTING_TICKET", second.ID, ownerID, "", "ticketTitle", "Verified light"},
		{"REPORT_REJECTED", reject.ID, dualID, "", "reason", "outside scope"},
		{"RESOLVED", "", dualID, "#feedback", "resolutionSummary", "Repaired entrance"},
		{"RESOLVED", "", ownerID, "#feedback", "resolutionSummary", "Repaired entrance"},
	} {
		var snapshots []struct{ Detail, Link string }
		query := db.DB(ctx).Table("email_notification_logs").
			Select("payload ->> ? AS detail, payload ->> 'ctaURL' AS link", expectation.key).
			Where("event_type=? AND recipient_user_id=?", expectation.event, expectation.recipient)
		switch expectation.event {
		case "REPORT_REJECTED":
			query = query.Where("ticket_id IS NULL AND report_id=?", expectation.reportID)
		case "RESOLVED":
			query = query.Where("ticket_id=? AND report_id IS NULL AND payload ->> 'completionNotes' LIKE ?", target.TicketID, "%Repaired entrance%")
		default:
			query = query.Where("ticket_id=? AND report_id=?", target.TicketID, expectation.reportID)
		}
		if err := query.Scan(&snapshots).Error; err != nil || len(snapshots) != 1 {
			t.Fatalf("%s: expected one recipient snapshot, got %d: %v", expectation.event, len(snapshots), err)
		}
		path := "/tickets/" + target.TicketNumber + expectation.fragment
		if expectation.event == "REPORT_REJECTED" {
			path = "/my-reports"
		}
		if snapshots[0].Link != origin+path || !strings.Contains(snapshots[0].Detail, expectation.value) {
			t.Fatalf("%s: wrong snapshot %+v", expectation.event, snapshots[0])
		}
	}
	var autoCount int64
	err = db.DB(ctx).Table("public_activity_events").Where("ticket_id=? AND type='AUTO_RESOLVED' AND actor_role='SYSTEM' AND actor_id IS NULL", target.TicketID).Count(&autoCount).Error
	if err != nil || autoCount != 1 {
		t.Fatalf("auto resolution event count = %d: %v", autoCount, err)
	}
	for _, expectation := range []struct{ id, action string }{
		{first.ID, "CONFIRM_NEW"}, {target.TicketID, "CREATE"}, {second.ID, "CONFIRM_EXISTING"}, {reject.ID, "REJECT"},
		{target.TicketID, "AUTO_RESOLVED"},
	} {
		var count int64
		err := db.DB(ctx).Table("audit_logs").Where("entity_id=? AND action=?", expectation.id, expectation.action).Count(&count).Error
		if err != nil || count != 1 {
			t.Fatalf("%s audit count = %d: %v", expectation.action, count, err)
		}
	}
	send(t, app, "PATCH", correctionPath, changedContent, reviewer).want(t, 404, "NOT_FOUND")
	lateImage := upload(owner)
	submit(owner, lateImage, &target.TicketID).want(t, 409, "TICKET_IS_FINAL")
	draft := readReport(t, send(t, app, "POST", reports+"/drafts", fmt.Sprintf(`{%s,"imageIds":[%q]}`, fields, lateImage), owner), 201, "DRAFT")
	send(t, app, "POST", reports+"/"+draft.ID+"/submit", fmt.Sprintf(`{"requestedTargetTicketId":%q}`, target.TicketID), owner).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "POST", reports+"/"+draft.ID+"/submit", "{}", owner).want(t, 200, "PENDING_REVIEW")
	confirm(draft.ID, "confirm-existing", attach, reviewer).want(t, 409, "TICKET_IS_FINAL")
	send(t, app, "GET", workspace+"/tickets", "", reviewer).want(t, 200, `"items":[]`)
	send(t, app, "GET", workspace+"/tickets?status=RESOLVED", "", reviewer).want(t, 200, target.TicketNumber)
	execute("UPDATE categories SET is_active=true WHERE id=?", categories[0])

	// Hold the confirmation transaction open as the other reviewer begins a competing request.
	// The losing action must re-read the report state after the winner commits.
	for _, opposingAction := range []string{"confirm-new", "reject"} {
		t.Run("concurrent "+opposingAction, func(t *testing.T) {
			candidate := readReport(t, submit(owner, upload(owner), nil), 201, "PENDING_REVIEW")
			execute("UPDATE reports SET requested_target_ticket_id=? WHERE id=?", target.TicketID, candidate.ID)
			payload := newPayload(1, departments[1], departments[2])
			opposingPayload := payload
			if opposingAction == "reject" {
				opposingPayload = `{"expectedVersion":1,"reason":"outside scope"}`
			}
			atAudit := make(chan struct{})
			release := make(chan struct{})
			recorder.onConfirm = func() {
				close(atAudit)
				<-release
			}
			results := make(chan response, 2)
			var before, after int64
			if err := db.DB(ctx).Table("tickets").Count(&before).Error; err != nil {
				t.Fatal(err)
			}
			go func() { results <- confirm(candidate.ID, "confirm-new", payload, reviewer) }()
			select {
			case <-atAudit:
			case <-time.After(3 * time.Second):
				close(release)
				t.Fatal("confirmation did not reach audit while holding the report lock")
			}
			competing := make(chan struct{})
			go func() {
				close(competing)
				results <- confirm(candidate.ID, opposingAction, opposingPayload, dual)
			}()
			<-competing
			close(release)
			winner, loser := <-results, <-results
			recorder.onConfirm = nil
			if winner.StatusCode == 409 {
				winner, loser = loser, winner
			}
			loser.want(t, 409, "TRANSITION_FORBIDDEN")
			if err := db.DB(ctx).Table("tickets").Count(&after).Error; err != nil {
				t.Fatal(err)
			}
			winner.want(t, 201, "ticketNumber")
			if after != before+1 {
				t.Fatalf("should create exactly one ticket: %d → %d", before, after)
			}
			raceTicket := reviewJSON[review.ConfirmResult](t, winner)
			overrides := getAudit(candidate.ID, "CONFIRM_NEW")
			var details struct{ Overrides map[string]bool }
			if err := json.Unmarshal([]byte(overrides.Details), &details); err != nil || !details.Overrides["targetTicketId"] {
				t.Fatalf("missing overridden hint in audit: %s (%v)", overrides.Details, err)
			}
			execute("UPDATE tickets SET status='IN_PROGRESS' WHERE id=?", raceTicket.TicketID)
			execute("UPDATE ticket_department_assignments SET is_completed=true, completed_by=?, completed_at=now() WHERE ticket_id=? AND department_id=?",
				reviewerID, raceTicket.TicketID, departments[1])
			send(t, app, "PUT", workspace+"/tickets/"+raceTicket.TicketID+"/departments", replace(departments[1]), reviewer).want(t, 200, "RESOLVED")
			var resolvedCount int64
			err := db.DB(ctx).Table("public_activity_events").Where("ticket_id=? AND type='AUTO_RESOLVED' AND old_status='IN_PROGRESS' AND new_status='RESOLVED'", raceTicket.TicketID).Count(&resolvedCount).Error
			if err != nil || resolvedCount != 1 {
				t.Fatalf("in-progress auto-resolution events: %d %v", resolvedCount, err)
			}
		})
	}
	send(t, app, "GET", queue+"?q=%00", "", reviewer).want(t, 400, "INVALID_REQUEST")
	send(t, app, "GET", workspace+"/tickets?q=%00", "", reviewer).want(t, 400, "INVALID_REQUEST")
	resolvedDetail := send(t, app, "GET", ticketPath, "", reviewer)
	resolvedDetail.want(t, 200, target.TicketNumber)
	var rawTicket map[string]any
	if err := json.Unmarshal(resolvedDetail.body, &rawTicket); err != nil {
		t.Fatalf("decode raw ticket: %v", err)
	}
	for _, field := range []string{"confirmedAt", "resolvedAt"} {
		if value, ok := rawTicket[field].(string); !ok || !strings.HasSuffix(value, "Z") {
			t.Fatalf("%s = %#v, want UTC Z-formatted timestamp", field, rawTicket[field])
		}
	}

	cmd := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations", "down-to", "20261130050755")
	cmd.Dir = "../.."
	cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
	if out, err := cmd.CombinedOutput(); err == nil || !strings.Contains(string(out), "while rejection notifications exist") {
		t.Fatalf("expected rollback guard: %v %s", err, strings.ReplaceAll(string(out), dsn, "[database URL]"))
	}
}

func reviewJSON[T any](t *testing.T, result response) T {
	t.Helper()
	var value T
	if err := json.Unmarshal(result.body, &value); err != nil {
		t.Fatalf("decode reviewer response: %v: %s", err, result.body)
	}
	return value
}

type stubQueueAnalyzer struct {
	run func(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error)
}

func (s stubQueueAnalyzer) Analyze(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
	return s.run(ctx, input)
}

type stubTriageAndEmbedAnalyzer struct {
	analyze func(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error)
	embed   func(ctx context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error)
}

func (s stubTriageAndEmbedAnalyzer) Analyze(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
	return s.analyze(ctx, input)
}

func (s stubTriageAndEmbedAnalyzer) EmbedTicket(ctx context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error) {
	return s.embed(ctx, input, summaryWeight, reportsWeight)
}

func TestTicketEmbeddingsMigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	if !db.DB(t.Context()).Migrator().HasTable("ticket_embeddings") {
		t.Fatal("expected ticket_embeddings table after initial migrations")
	}
	for _, args := range [][]string{{"down-to", "20261130121500"}, {"up"}} {
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
		cmd := exec.CommandContext(ctx, "go", append([]string{"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations"}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		output, err := cmd.CombinedOutput()
		cancel()
		if err != nil {
			t.Fatalf("goose %v: %v\n%s", args, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
		}
		hasColumn := db.DB(t.Context()).Migrator().HasColumn("ai_analysis_runs", "match_decision")
		if args[0] == "down-to" && !hasColumn {
			t.Fatal("expected match_decision column to be restored on down migration")
		}
		if args[0] == "up" && hasColumn {
			t.Fatal("expected match_decision column to be dropped on up migration")
		}
	}
}

func TestTicketEmbeddingMatchingAndFilterPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	clock := func() time.Time { return time.Date(2026, 11, 30, 11, 0, 0, 0, time.UTC) }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "reviewer": account("reviewer@ku.th", "reviewer"),
	}}, clock)

	var categories, departments []string
	if err := db.DB(ctx).Table("categories").Order("id").Pluck("id", &categories).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Table("departments").Order("id").Pluck("id", &departments).Error; err != nil {
		t.Fatal(err)
	}

	var embedCalls []tickets.TicketEmbeddingInput
	analyzer := &stubTriageAndEmbedAnalyzer{
		analyze: func(_ context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
			vec := []float64{1, 0, 0}
			kws := []string{"สายไฟเปลือย", "ศร.1"}
			if strings.Contains(input.Title, "ม้านั่ง") {
				vec = []float64{0, 0, 1}
				kws = []string{"ม้านั่ง", "ลานกีฬา"}
			}
			return reports.AnalyzeOutput{
				RequestID: "req-embed-match",
				Provider:  "gemini",
				Model:     "gemini-2.5-flash",
				LatencyMS: 85,
				Keywords:  kws,
				Classification: &reports.AnalyzeClassification{
					CategoryCode: categories[0],
					Confidence:   0.91,
				},
				Severity: &reports.AnalyzeSeverity{
					Level:      "HIGH",
					RiskScore:  2.2,
					Confidence: 0.9,
				},
				RecommendedDepartments: []reports.AnalyzeDepartment{
					{DepartmentCode: departments[0], Confidence: 0.9},
				},
				Embedding: &reportDomain.Embedding{
					Model:       "gemini-embedding-001",
					Dimensions:  3,
					TextVersion: "v1",
					Values:      vec,
				},
			}, nil
		},
		embed: func(_ context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error) {
			embedCalls = append(embedCalls, input)
			if summaryWeight != 0.6 || reportsWeight != 0.4 {
				t.Fatalf("unexpected embed weights: %v / %v", summaryWeight, reportsWeight)
			}
			vec := []float64{0.96, 0.28, 0}
			if len(input.ReportEmbeddings) == 2 {
				vec = []float64{0.98, 0.20, 0}
			}
			return reportDomain.Embedding{
				Model:       "gemini-embedding-001",
				Dimensions:  3,
				TextVersion: "v1",
				Values:      vec,
			}, nil
		},
	}

	_, reportSvc, reviewSvc, err := registerReports(app, db, auth, storage.NewMemory(), master, audit, nil, analyzer, nil, clock)
	if err != nil {
		t.Fatal(err)
	}
	_, owner := login(t, app, "owner", "/")
	_, reviewer := login(t, app, "reviewer", "/")
	reviewerID, _ := me(t, app, reviewer)
	if err := db.DB(ctx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", reviewerID).Error; err != nil {
		t.Fatal(err)
	}

	var pngBytes bytes.Buffer
	if err := png.Encode(&pngBytes, image.NewNRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	upload := func() string {
		res := mediaUpload(t, app, owner, origin, pngBytes.Bytes())
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}

	// 1. Submit & confirm first report -> async ticket embedding persisted in ticket_embeddings
	r1Img := upload()
	r1 := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"สายไฟเปลือย ศร.1","description":"สายไฟหลุดข้างอาคาร","locationName":"ศร.1","lat":13.85,"lng":100.56,"imageIds":[%q]}`, r1Img), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	confirmBody1 := fmt.Sprintf(`{"expectedVersion":1,"title":"สายไฟเปลือยข้าง ศร.1","summary":"ตู้ไฟและสายไฟเปลือย","reportTitle":"สายไฟเปลือย ศร.1","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":[%q]}`, categories[0], departments[0])
	t1 := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r1.ID+"/confirm-new", confirmBody1, reviewer))
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	if len(embedCalls) != 1 || embedCalls[0].TicketID != t1.TicketID || len(embedCalls[0].ReportEmbeddings) != 1 || len(embedCalls[0].Keywords) != 2 {
		t.Fatalf("unexpected embed calls after confirm-new: %+v", embedCalls)
	}
	var embRow struct {
		EmbeddingModel       string
		EmbeddingDimensions  int
		EmbeddingTextVersion string
	}
	if err := db.DB(ctx).Table("ticket_embeddings").Select("embedding_model, embedding_dimensions, embedding_text_version").Where("ticket_id = ?", t1.TicketID).Take(&embRow).Error; err != nil {
		t.Fatalf("expected ticket_embeddings row: %v", err)
	}
	if embRow.EmbeddingModel != "gemini-embedding-001" || embRow.EmbeddingDimensions != 3 || embRow.EmbeddingTextVersion != "v1" {
		t.Fatalf("unexpected ticket_embeddings metadata: %+v", embRow)
	}

	// 2. Create a RESOLVED ticket with identical vector/title -> must NEVER be matched
	r2Img := upload()
	r2 := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"สายไฟเปลือย ศร.1 เดิม","description":"แก้ไขแล้ว","locationName":"ศร.1","lat":13.85,"lng":100.56,"imageIds":[%q]}`, r2Img), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	confirmBody2 := fmt.Sprintf(`{"expectedVersion":1,"title":"สายไฟเปลือย ศร.1","summary":"แก้ไขเสร็จแล้ว","reportTitle":"สายไฟเปลือย ศร.1","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":[%q]}`, categories[0], departments[0])
	t2 := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r2.ID+"/confirm-new", confirmBody2, reviewer))
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Exec("UPDATE tickets SET status = 'RESOLVED', resolved_at = now() WHERE id = ?", t2.TicketID).Error; err != nil {
		t.Fatal(err)
	}

	// 3. Submit matching report -> matches Active t1 ONLY (excludes RESOLVED t2)
	r3Img := upload()
	r3 := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"สายไฟเปลือยข้าง ศร.1","description":"พบสายไฟเปลือย","locationName":"ศร.1","lat":13.85,"lng":100.56,"imageIds":[%q]}`, r3Img), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	qMatched := reviewJSON[review.QueueResult](t, send(t, app, "GET", "/api/v1/reviewer/queue?reportNumber="+*r3.ReportNumber, "", reviewer))
	if len(qMatched.Items) != 1 || qMatched.Items[0].LatestAiRun == nil {
		t.Fatalf("expected hydrated matched report in queue: %+v", qMatched)
	}
	matchedRun := qMatched.Items[0].LatestAiRun
	if matchedRun.MatchDecision == nil || *matchedRun.MatchDecision != reportDomain.AIMatched ||
		matchedRun.CandidateTicketID == nil || *matchedRun.CandidateTicketID != t1.TicketID ||
		matchedRun.CandidateSimilarity == nil || *matchedRun.CandidateSimilarity < 65 ||
		len(matchedRun.SimilarCandidates) != 1 || matchedRun.SimilarCandidates[0].TicketID != t1.TicketID {
		t.Fatalf("unexpected active-only match result: %+v", matchedRun)
	}

	// 4. Submit unrelated report -> NO_MATCH
	r4Img := upload()
	r4 := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"ม้านั่งหัก","description":"ม้านั่งไม้หักที่ลานกีฬา","locationName":"ลานกีฬา","lat":13.84,"lng":100.57,"imageIds":[%q]}`, r4Img), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	qNoMatch := reviewJSON[review.QueueResult](t, send(t, app, "GET", "/api/v1/reviewer/queue?reportNumber="+*r4.ReportNumber, "", reviewer))
	noMatchRun := qNoMatch.Items[0].LatestAiRun
	if noMatchRun == nil || noMatchRun.MatchDecision == nil || *noMatchRun.MatchDecision != reportDomain.AINoMatch ||
		noMatchRun.CandidateTicketID != nil || len(noMatchRun.SimilarCandidates) != 0 {
		t.Fatalf("expected NO_MATCH for unrelated report: %+v", noMatchRun)
	}

	// 4b. Create a new Active Ticket matching r4 AFTER r4 was analyzed -> opening r4 dynamically recalculates to MATCHED
	r5Img := upload()
	r5 := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"ม้านั่งหัก ลานกีฬา","description":"ม้านั่งไม้หักที่ลานกีฬา","locationName":"ลานกีฬา","lat":13.84,"lng":100.57,"imageIds":[%q]}`, r5Img), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	confirmBody3 := fmt.Sprintf(`{"expectedVersion":1,"title":"ม้านั่งหัก ลานกีฬา","summary":"ม้านั่งไม้หักที่ลานกีฬา","reportTitle":"ม้านั่งหัก ลานกีฬา","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":0,"affectedScope":0,"urgency":0},"departmentIds":[%q]}`, categories[0], departments[0])
	t3 := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r5.ID+"/confirm-new", confirmBody3, reviewer))
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	// Make t3 embedding match r4's {0, 0, 1} vector in ticket_embeddings
	if err := db.DB(ctx).Exec(`UPDATE ticket_embeddings SET embedding_values = '{0,0,1}' WHERE ticket_id = ?`, t3.TicketID).Error; err != nil {
		t.Fatal(err)
	}
	qLiveRecalc := reviewJSON[review.QueueResult](t, send(t, app, "GET", "/api/v1/reviewer/queue?reportNumber="+*r4.ReportNumber, "", reviewer))
	recalcRun := qLiveRecalc.Items[0].LatestAiRun
	if recalcRun == nil || recalcRun.MatchDecision == nil || *recalcRun.MatchDecision != reportDomain.AIMatched ||
		recalcRun.CandidateTicketID == nil || *recalcRun.CandidateTicketID != t3.TicketID {
		t.Fatalf("expected live recalculation of r4 to MATCH t3, got: %+v", recalcRun)
	}

	// 5. Confirm existing report into t1 -> async ticket embedding refreshed with 2 report embeddings
	confirmExistingBody := fmt.Sprintf(`{"expectedVersion":1,"targetTicketId":%q,"reportTitle":"สายไฟเปลือยข้าง ศร.1 (เพิ่มเติม)","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":[%q]}`, t1.TicketID, categories[0], departments[0])
	send(t, app, "POST", "/api/v1/reviewer/reports/"+r3.ID+"/confirm-existing", confirmExistingBody, reviewer).want(t, 200, t1.TicketNumber)
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	if len(embedCalls) != 4 || embedCalls[3].TicketID != t1.TicketID || len(embedCalls[3].ReportEmbeddings) != 2 {
		t.Fatalf("expected refreshed embedding input with both reports after confirm-existing, got %+v", embedCalls)
	}

	var refreshed bool
	if err := db.DB(ctx).Table("ticket_embeddings").
		Select("embedding_values = ARRAY[0.98, 0.20, 0]::double precision[]").
		Where("ticket_id = ?", t1.TicketID).Scan(&refreshed).Error; err != nil || !refreshed {
		t.Fatalf("expected persisted embedding refresh after confirm-existing: %v", err)
	}

	// 6. GET /api/v1/reviewer/tickets?ids= hydration & validation
	idsRes := send(t, app, "GET", "/api/v1/reviewer/tickets?ids="+t1.TicketID+","+t1.TicketID+","+t2.TicketID, "", reviewer)
	idsRes.want(t, 200, t1.TicketNumber)
	var idsPage struct {
		Items []review.TicketSummary `json:"items"`
	}
	if err := json.Unmarshal(idsRes.body, &idsPage); err != nil {
		t.Fatalf("decode ids tickets: %v", err)
	}
	if len(idsPage.Items) != 1 || idsPage.Items[0].ID != t1.TicketID {
		t.Fatalf("expected only active t1 once from ?ids=, got: %+v", idsPage.Items)
	}

	send(t, app, "GET", "/api/v1/reviewer/tickets?ids=not-a-uuid", "", reviewer).want(t, 400, "INVALID_REQUEST")
	eleven := make([]string, 11)
	for i := range eleven {
		eleven[i] = uuid.NewString()
	}
	send(t, app, "GET", "/api/v1/reviewer/tickets?ids="+strings.Join(eleven, ","), "", reviewer).want(t, 400, "INVALID_REQUEST")
}

func TestReviewerQueueAIHydrationAndFilterPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	clock := func() time.Time { return time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC) }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "reviewer": account("reviewer@ku.th", "reviewer"),
	}}, clock)

	var categories, departments []string
	if err := db.DB(ctx).Table("categories").Order("id").Pluck("id", &categories).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Table("departments").Order("id").Pluck("id", &departments).Error; err != nil {
		t.Fatal(err)
	}

	shouldFail := false
	var overrideRun func(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error)
	analyzer := stubQueueAnalyzer{run: func(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
		if overrideRun != nil {
			return overrideRun(ctx, input)
		}
		if shouldFail {
			return reports.AnalyzeOutput{}, fmt.Errorf("upstream timeout")
		}
		return reports.AnalyzeOutput{
			RequestID: "req-queue-ai-1",
			Provider:  "gemini",
			Model:     "gemini-2.5-flash",
			LatencyMS: 120,
			Keywords:  []string{"ทางเดินมืด", "ไฟดับ"},
			Classification: &reports.AnalyzeClassification{
				CategoryCode:     categories[0],
				Confidence:       0.92,
				AlternativeCodes: []string{categories[1]},
				Reason:           "หลอดไฟทางเดินดับหลายจุด",
			},
			Severity: &reports.AnalyzeSeverity{
				Level:             "HIGH",
				RiskScore:         2.2,
				SafetyRisk:        3,
				OperationalImpact: 2,
				AffectedScope:     2,
				Urgency:           2,
				Confidence:        0.88,
				Reason:            "เสี่ยงอันตรายช่วงเวลากลางคืน",
			},
			RecommendedDepartments: []reports.AnalyzeDepartment{
				{DepartmentCode: departments[0], Confidence: 0.91, Reason: "ดูแลระบบไฟฟ้าอาคารและทางเดิน"},
			},
		}, nil
	}}

	_, reportSvc, _, err := registerReports(app, db, auth, storage.NewMemory(), master, audit, nil, analyzer, nil, clock)
	if err != nil {
		t.Fatal(err)
	}
	_, owner := login(t, app, "owner", "/")
	_, reviewer := login(t, app, "reviewer", "/")
	reviewerID, _ := me(t, app, reviewer)
	if err := db.DB(ctx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", reviewerID).Error; err != nil {
		t.Fatal(err)
	}

	var pngBytes bytes.Buffer
	if err := png.Encode(&pngBytes, image.NewNRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	upload := func() string {
		res := mediaUpload(t, app, owner, origin, pngBytes.Bytes())
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}

	firstImg := upload()
	first := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"Dark walkway","description":"No lights","locationName":"Gate","lat":13.85,"lng":100.56,"imageIds":[%q]}`, firstImg), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}

	shouldFail = true
	secondImg := upload()
	second := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"Broken bench","description":"Wood cracked","locationName":"Plaza","lat":13.85,"lng":100.56,"imageIds":[%q]}`, secondImg), owner), 201, "PENDING_REVIEW")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}

	const srcCampus = "b5500000-0000-4000-8000-000000000003"
	const bknCampus = "b5500000-0000-4000-8000-000000000001"
	const workspace = "/api/v1/reviewer"
	send(t, app, "GET", workspace+"/queue?campusId="+srcCampus, "", reviewer).want(t, 403, "FORBIDDEN")
	send(t, app, "GET", workspace+"/tickets?campusId="+srcCampus, "", reviewer).want(t, 403, "FORBIDDEN")
	setReviewerTestCampus(ctx, t, db, reviewerID, "SRC")
	send(t, app, "GET", workspace+"/queue", "", reviewer).want(t, 200, `"items":[]`)
	send(t, app, "GET", workspace+"/queue?campusId="+bknCampus, "", reviewer).want(t, 403, "FORBIDDEN")
	send(t, app, "GET", workspace+"/queue?reportNumber="+*first.ReportNumber, "", reviewer).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", workspace+"/reports/"+first.ID+"/reject",
		fmt.Sprintf(`{"expectedVersion":%d,"reason":"Outside campus"}`, first.Version), reviewer).want(t, 403, "FORBIDDEN")
	setReviewerTestCampus(ctx, t, db, reviewerID, "BKN")

	completedRes := send(t, app, "GET", "/api/v1/reviewer/queue?aiStatus=COMPLETED", "", reviewer)
	completedRes.want(t, 200, *first.ReportNumber)
	completedQueue := reviewJSON[review.QueueResult](t, completedRes)
	if len(completedQueue.Items) != 1 || completedQueue.Items[0].ID != first.ID {
		t.Fatalf("expected only first report in COMPLETED queue, got: %s", completedRes.body)
	}
	aiRun := completedQueue.Items[0].LatestAiRun
	if aiRun == nil || aiRun.Status != "COMPLETED" ||
		aiRun.SuggestedCategoryID == nil || *aiRun.SuggestedCategoryID != categories[0] ||
		aiRun.CategoryConfidence == nil || *aiRun.CategoryConfidence != 92 ||
		aiRun.CategoryReason == nil || *aiRun.CategoryReason != "หลอดไฟทางเดินดับหลายจุด" ||
		aiRun.AlternativeCategoryID == nil || *aiRun.AlternativeCategoryID != categories[1] ||
		aiRun.SuggestedSeverity == nil || *aiRun.SuggestedSeverity != "HIGH" ||
		aiRun.SeverityDetails == nil || aiRun.SeverityDetails.Factors.SafetyRisk != 3 ||
		len(aiRun.RecommendedDepartmentIDs) != 1 || aiRun.RecommendedDepartmentIDs[0] != departments[0] ||
		len(aiRun.RecommendedDepartments) != 1 || aiRun.RecommendedDepartments[0].Reason != "ดูแลระบบไฟฟ้าอาคารและทางเดิน" ||
		len(aiRun.Keywords) != 2 {
		t.Fatalf("unexpected hydrated latestAiRun: %+v", aiRun)
	}

	failedRes := send(t, app, "GET", "/api/v1/reviewer/queue?aiStatus=FAILED", "", reviewer)
	failedRes.want(t, 200, *second.ReportNumber)
	failedQueue := reviewJSON[review.QueueResult](t, failedRes)
	if len(failedQueue.Items) != 1 || failedQueue.Items[0].ID != second.ID || failedQueue.Items[0].LatestAiRun == nil || failedQueue.Items[0].LatestAiRun.Status != "FAILED" {
		t.Fatalf("unexpected FAILED queue response: %s", failedRes.body)
	}

	send(t, app, "GET", "/api/v1/reviewer/queue?aiStatus=NOT_RUN", "", reviewer).want(t, 200, `"items":[]`)

	// Pending AI run filter
	thirdImg := upload()
	blockPending := make(chan struct{})
	pendingStarted := make(chan struct{})
	overrideRun = func(_ context.Context, _ reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
		close(pendingStarted)
		<-blockPending
		return reports.AnalyzeOutput{}, fmt.Errorf("cancelled")
	}
	third := readReport(t, send(t, app, "POST", "/api/v1/reports",
		fmt.Sprintf(`{"title":"Pending AI report","description":"Waiting for AI","locationName":"Gate","lat":13.85,"lng":100.56,"imageIds":[%q]}`, thirdImg), owner), 201, "PENDING_REVIEW")
	select {
	case <-pendingStarted:
	case <-time.After(3 * time.Second):
		close(blockPending)
		t.Fatal("pending AI run did not start")
	}
	pendingRes := send(t, app, "GET", "/api/v1/reviewer/queue?aiStatus=PENDING", "", reviewer)
	pendingRes.want(t, 200, *third.ReportNumber)
	pendingQueue := reviewJSON[review.QueueResult](t, pendingRes)
	if len(pendingQueue.Items) != 1 || pendingQueue.Items[0].ID != third.ID ||
		pendingQueue.Items[0].LatestAiRun == nil || pendingQueue.Items[0].LatestAiRun.Status != "PENDING" {
		close(blockPending)
		t.Fatalf("unexpected PENDING queue response: %s", pendingRes.body)
	}
	close(blockPending)
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}

	// Edited report (v2) with only an outdated v1 COMPLETED run must match NOT_RUN and NOT match COMPLETED
	if err := db.DB(ctx).Exec("UPDATE reports SET version = 2 WHERE id = ?", first.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Exec("UPDATE ai_analysis_runs SET is_outdated = true WHERE report_id = ?", first.ID).Error; err != nil {
		t.Fatal(err)
	}
	send(t, app, "GET", "/api/v1/reviewer/queue?aiStatus=COMPLETED", "", reviewer).want(t, 200, `"items":[]`)
	notRunRes := send(t, app, "GET", "/api/v1/reviewer/queue?aiStatus=NOT_RUN", "", reviewer)
	notRunRes.want(t, 200, *first.ReportNumber)
	notRunQueue := reviewJSON[review.QueueResult](t, notRunRes)
	if len(notRunQueue.Items) != 1 || notRunQueue.Items[0].ID != first.ID {
		t.Fatalf("expected outdated v1 report to match NOT_RUN, got: %s", notRunRes.body)
	}

	// Restore active v1 COMPLETED run on first report and verify BR-AUD-005 AI override auditing on confirm-new
	if err := db.DB(ctx).Exec("UPDATE reports SET version = 1 WHERE id = ?", first.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Exec("UPDATE ai_analysis_runs SET is_outdated = false WHERE report_id = ?", first.ID).Error; err != nil {
		t.Fatal(err)
	}
	confirmBody := fmt.Sprintf(`{"expectedVersion":1,"title":"Dark walkway","summary":"No lights","reportTitle":"Dark walkway","categoryId":%q,"severityFactors":{"safetyRisk":3,"operationalImpact":0,"affectedScope":0,"urgency":0},"departmentIds":[%q]}`,
		categories[1], departments[0])
	send(t, app, "POST", "/api/v1/reviewer/reports/"+first.ID+"/confirm-new", confirmBody, reviewer).want(t, 201, "ticketNumber")
	var auditDetailsRaw string
	if err := db.DB(ctx).Table("audit_logs").Select("details::text").
		Where("entity_type = 'REPORT' AND entity_id = ? AND action = 'CONFIRM_NEW'", first.ID).
		Order("created_at DESC").Limit(1).Scan(&auditDetailsRaw).Error; err != nil {
		t.Fatal(err)
	}
	var auditDetails struct {
		AIRunID                 *string                      `json:"aiRunId"`
		Overrides               map[string]bool              `json:"overrides"`
		SeverityFactorOverrides map[string]bool              `json:"severityFactorOverrides"`
		AISeverityFactors       reportDomain.SeverityFactors `json:"aiSeverityFactors"`
		RiskScore               float64                      `json:"riskScore"`
		SafetyOverrideTriggered bool                         `json:"safetyOverrideTriggered"`
	}
	if err := json.Unmarshal([]byte(auditDetailsRaw), &auditDetails); err != nil {
		t.Fatalf("decode confirm audit details: %v (%s)", err, auditDetailsRaw)
	}
	if auditDetails.AIRunID == nil || *auditDetails.AIRunID != aiRun.ID ||
		!auditDetails.Overrides["categoryId"] || !auditDetails.Overrides["severity"] ||
		auditDetails.Overrides["departmentIds"] || auditDetails.Overrides["reportTitle"] ||
		!auditDetails.Overrides["severityFactors"] || !auditDetails.SafetyOverrideTriggered || auditDetails.RiskScore != 1.2 ||
		auditDetails.AISeverityFactors.SafetyRisk != 3 || auditDetails.AISeverityFactors.Urgency != 2 ||
		auditDetails.SeverityFactorOverrides["safetyRisk"] || !auditDetails.SeverityFactorOverrides["urgency"] {
		t.Fatalf("unexpected BR-AUD-005 AI override audit: %s", auditDetailsRaw)
	}
}

type stubReevalAnalyzer struct {
	analyze   func(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error)
	embed     func(ctx context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error)
	summarize func(ctx context.Context, input review.ReevaluationInput) (review.ReevaluationOutput, error)
	merge     func(ctx context.Context, input review.MergePreviewInput) (review.MergeTicketsPreview, error)
}

func (s stubReevalAnalyzer) Analyze(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
	return s.analyze(ctx, input)
}

func (s stubReevalAnalyzer) EmbedTicket(ctx context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error) {
	return s.embed(ctx, input, summaryWeight, reportsWeight)
}

func (s stubReevalAnalyzer) SummarizeTicket(ctx context.Context, input review.ReevaluationInput) (review.ReevaluationOutput, error) {
	return s.summarize(ctx, input)
}

func (s stubReevalAnalyzer) MergeTickets(ctx context.Context, input review.MergePreviewInput) (review.MergeTicketsPreview, error) {
	if s.merge != nil {
		return s.merge(ctx, input)
	}
	return review.MergeTicketsPreview{}, nil
}

func TestTicketReevaluationLifecyclePostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	clock := func() time.Time { return time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC) }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "reviewer": account("reviewer@ku.th", "reviewer"),
	}}, clock)

	var categories, departments []string
	if err := db.DB(ctx).Table("categories").Order("id").Pluck("id", &categories).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Table("departments").Order("id").Pluck("id", &departments).Error; err != nil {
		t.Fatal(err)
	}

	summarizeCalls := 0
	var capturedTitles []string
	analyzer := stubReevalAnalyzer{
		analyze: func(_ context.Context, _ reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
			return reports.AnalyzeOutput{
				RequestID: "req-1", Provider: "mock", Model: "gemini-2.5-flash",
				Keywords: []string{"light"},
			}, nil
		},
		embed: func(_ context.Context, _ tickets.TicketEmbeddingInput, _, _ float64) (reportDomain.Embedding, error) {
			return reportDomain.Embedding{Model: "gemini-embedding-001", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}}, nil
		},
		summarize: func(_ context.Context, in review.ReevaluationInput) (review.ReevaluationOutput, error) {
			summarizeCalls++
			if summarizeCalls == 1 {
				return review.ReevaluationOutput{}, fmt.Errorf("upstream 503")
			}
			capturedTitles = make([]string, 0, len(in.Reports))
			for _, rep := range in.Reports {
				capturedTitles = append(capturedTitles, rep.Title)
			}
			rationale := "พบสายไฟเปลือยเพิ่มเติม"
			model := "gemini-2.5-flash"
			return review.ReevaluationOutput{
				SuggestedTitle:           "Updated: Broken light & exposed wire",
				SuggestedSummary:         fmt.Sprintf("Synthesized from %d reports", len(in.Reports)),
				SuggestedSeverity:        "CRITICAL",
				SeverityDetails:          bootstrapSeverityDetails("CRITICAL"),
				RecommendedDepartmentIDs: []string{departments[0]},
				Rationale:                &rationale,
				ModelVersion:             &model,
			}, nil
		},
	}

	objects := storage.NewMemory()
	_, reportSvc, reviewSvc, err := registerReports(app, db, auth, objects, master, audit, nil, analyzer, nil, clock)
	if err != nil {
		t.Fatal(err)
	}

	_, owner := login(t, app, "owner", "/")
	_, reviewer := login(t, app, "reviewer", "/")
	reviewerID, _ := me(t, app, reviewer)
	if err := db.DB(ctx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", reviewerID).Error; err != nil {
		t.Fatal(err)
	}

	var buf bytes.Buffer
	img := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	_ = png.Encode(&buf, img)
	upload := func() string {
		res := mediaUpload(t, app, owner, origin, buf.Bytes())
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}
	createReport := func(title, desc string) string {
		body := fmt.Sprintf(`{"title":%q,"description":%q,"locationName":"Gate","lat":13.85,"lng":100.56,"imageIds":[%q]}`,
			title, desc, upload())
		res := send(t, app, "POST", "/api/v1/reports", body, owner)
		res.want(t, 201, "PENDING_REVIEW")
		return reviewJSON[struct{ ID string }](t, res).ID
	}

	r1 := createReport("Broken light", "Lamp off")
	r2 := createReport("Exposed wire", "Sparks visible")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}

	confirmNew := fmt.Sprintf(`{"expectedVersion":1,"title":"Broken light","summary":"Lamp off","reportTitle":"Reviewed r1 title","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":[%q,%q]}`,
		categories[0], departments[0], departments[1])
	t1 := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r1+"/confirm-new", confirmNew, reviewer))

	// Attaching r2 triggers UC-AI-003 (1st call fails gracefully, leaving sanitized FAILED pendingReevaluation).
	confirmExisting := fmt.Sprintf(`{"expectedVersion":1,"targetTicketId":%q,"reportTitle":"Reviewed r2 title","categoryId":%q,"severityFactors":{"safetyRisk":3,"operationalImpact":0,"affectedScope":0,"urgency":0},"departmentIds":[%q]}`,
		t1.TicketID, categories[0], departments[0])
	send(t, app, "POST", "/api/v1/reviewer/reports/"+r2+"/confirm-existing", confirmExisting, reviewer).want(t, 200, t1.TicketNumber)
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}

	detail1 := reviewJSON[review.TicketDetail](t, send(t, app, "GET", "/api/v1/reviewer/tickets/"+t1.TicketNumber, "", reviewer))
	if detail1.PendingReevaluation == nil || detail1.PendingReevaluation.Status != reportDomain.AIFailed || detail1.ReevaluationRevision != 1 ||
		detail1.PendingReevaluation.ErrorMessage == nil || strings.Contains(*detail1.PendingReevaluation.ErrorMessage, "upstream 503") {
		t.Fatalf("expected sanitized FAILED pendingReevaluation at rev 1, got %+v (rev %d)", detail1.PendingReevaluation, detail1.ReevaluationRevision)
	}
	failedID := detail1.PendingReevaluation.ID

	// Dismissing a PENDING run prevents async Complete/Fail from overwriting it.
	rDismissed := uuid.NewString()
	if err := db.DB(ctx).Exec(`
		INSERT INTO ticket_ai_reevaluations (id, ticket_id, triggered_by_report_id, ticket_revision, status, is_outdated, is_reviewed, created_at)
		VALUES (?, ?, ?, 99, 'PENDING', false, true, now())
	`, rDismissed, t1.TicketID, r2).Error; err != nil {
		t.Fatal(err)
	}
	pgReviewRepo := reviewDB.New(db, reportDB.New(db))
	if updated, err := pgReviewRepo.CompleteReevaluation(ctx, rDismissed, review.ReevaluationOutput{
		SuggestedTitle: "Should not overwrite", SuggestedSummary: "Summary", SuggestedSeverity: "LOW",
	}); err != nil || updated {
		t.Fatalf("expected CompleteReevaluation not to overwrite reviewed row, updated=%v err=%v", updated, err)
	}

	// Manual retry creates revision 2 (marks rev 1 outdated), forwards ai_generated_title, and completes.
	send(t, app, "POST", "/api/v1/reviewer/tickets/"+t1.TicketID+"/reevaluate", "", reviewer).want(t, 202, `"ticketRevision":2`)
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	slices.Sort(capturedTitles)
	if !slices.Equal(capturedTitles, []string{"Reviewed r1 title", "Reviewed r2 title"}) {
		t.Fatalf("expected ai_generated_title forwarded to SummarizeTicket, got %+v", capturedTitles)
	}

	detail2 := reviewJSON[review.TicketDetail](t, send(t, app, "GET", "/api/v1/reviewer/tickets/"+t1.TicketNumber, "", reviewer))
	if detail2.PendingReevaluation == nil || detail2.PendingReevaluation.Status != reportDomain.AICompleted || detail2.ReevaluationRevision != 2 {
		t.Fatalf("expected COMPLETED pendingReevaluation at rev 2, got %+v (rev %d)", detail2.PendingReevaluation, detail2.ReevaluationRevision)
	}
	if details := detail2.PendingReevaluation.SeverityDetails; details == nil || *details != bootstrapSeverityDetails("CRITICAL") {
		t.Fatalf("completed AI severity details: %+v", details)
	}
	if detail2.PendingReevaluation.SuggestedSummary == nil || *detail2.PendingReevaluation.SuggestedSummary != "Synthesized from 2 reports" {
		t.Fatalf("unexpected synthesized summary: %+v", detail2.PendingReevaluation.SuggestedSummary)
	}

	for _, expectation := range []struct{ id, entityType, action string }{
		{t1.TicketID, "TICKET", "TRIGGER_REEVALUATION"},
		{failedID, "AI_RUN", "REEVALUATE_FAILED"},
		{detail2.PendingReevaluation.ID, "AI_RUN", "REEVALUATE_COMPLETED"},
	} {
		var auditCount int64
		if err := db.DB(ctx).Table("audit_logs").
			Where("entity_id = ? AND entity_type = ? AND action = ?", expectation.id, expectation.entityType, expectation.action).
			Count(&auditCount).Error; err != nil || auditCount != 1 {
			t.Fatalf("expected 1 audit log for %+v, got %d (err=%v)", expectation, auditCount, err)
		}
	}

	// Applying outdated rev 1 fails with 409 STALE_REEVALUATION.
	send(t, app, "POST", "/api/v1/reviewer/tickets/"+t1.TicketID+"/reevaluations/"+failedID+"/apply", `{"action":"dismiss"}`, reviewer).want(t, 409, "STALE_REEVALUATION")

	// Mark departments[0] completed so applying rev 2 (which recommends only departments[0]) preserves completion and Auto-RESOLVED!
	if err := db.DB(ctx).Exec("UPDATE ticket_department_assignments SET is_completed = true, completed_by = ?, completed_at = now() WHERE ticket_id = ? AND department_id = ?",
		reviewerID, t1.TicketID, departments[0]).Error; err != nil {
		t.Fatal(err)
	}
	purger := testThreadPurger(t, db, objects, audit)
	reviewSvc.SetThreadPurger(purger)
	ownerID, _ := me(t, app, owner)
	keys := seedThreadRetention(t, db, objects, t1.TicketID, ownerID)
	if err := db.DB(ctx).Exec("UPDATE tickets SET status='WAITING_INFORMATION' WHERE id=?", t1.TicketID).Error; err != nil {
		t.Fatal(err)
	}
	var cursor string
	if err := db.DB(ctx).Raw("SELECT id FROM thread_messages WHERE ticket_id=? ORDER BY created_at DESC,id DESC LIMIT 1", t1.TicketID).Scan(&cursor).Error; err != nil {
		t.Fatal(err)
	}
	address := reviewLiveListener(t, app, auth, reviewSvc, db)
	stream := openLive(ctx, t, address+"/api/v1/tickets/"+t1.TicketID+"/thread/events", owner, cursor)

	applyRes := send(t, app, "POST", "/api/v1/reviewer/tickets/"+t1.TicketID+"/reevaluations/"+detail2.PendingReevaluation.ID+"/apply", `{"action":"apply"}`, reviewer)
	applyRes.want(t, 200, "RESOLVED")
	wantLiveTerminal(t, stream, `"ticketStatus":"RESOLVED"`)
	assertThreadRetention(t, db, purger, objects, t1.TicketID, keys, true)

	detailFinal := reviewJSON[review.TicketDetail](t, send(t, app, "GET", "/api/v1/reviewer/tickets/"+t1.TicketNumber, "", reviewer))
	if detailFinal.PendingReevaluation != nil || detailFinal.Title != "Updated: Broken light & exposed wire" || detailFinal.Severity != "CRITICAL" {
		t.Fatalf("unexpected final ticket after apply: %+v", detailFinal)
	}
}

func TestMergeTicketsPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	clock := func() time.Time { return time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC) }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, master, audit := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"rep_a":    account("rep_a@ku.th", "rep_a"),
		"rep_b":    account("rep_b@ku.th", "rep_b"),
		"reviewer": account("reviewer@ku.th", "reviewer"),
	}}, clock)

	var categories, departments []string
	if err := db.DB(ctx).Table("categories").Order("id").Pluck("id", &categories).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Table("departments").Order("id").Pluck("id", &departments).Error; err != nil {
		t.Fatal(err)
	}

	analyzer := stubReevalAnalyzer{
		analyze: func(_ context.Context, _ reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
			return reports.AnalyzeOutput{RequestID: "req-1", Provider: "mock", Model: "gemini-2.5-flash"}, nil
		},
		embed: func(_ context.Context, _ tickets.TicketEmbeddingInput, _, _ float64) (reportDomain.Embedding, error) {
			return reportDomain.Embedding{Model: "gemini-embedding-001", Dimensions: 2, TextVersion: "v1", Values: []float64{1, 0}}, nil
		},
		merge: func(_ context.Context, in review.MergePreviewInput) (review.MergeTicketsPreview, error) {
			cat := categories[0]
			rat := "รวมท่อน้ำแตกกับน้ำท่วมทางเดิน"
			mod := "gemini-2.5-flash"
			return review.MergeTicketsPreview{
				SuggestedTitle:           "Merged: " + in.Target.Title,
				SuggestedSummary:         in.Target.Summary + " + " + in.Source.Summary,
				SuggestedCategoryID:      &cat,
				SuggestedSeverity:        "CRITICAL",
				SeverityDetails:          bootstrapSeverityDetails("CRITICAL"),
				RecommendedDepartmentIDs: []string{departments[0], departments[1]},
				Keywords:                 []string{"ท่อน้ำแตก"},
				Rationale:                &rat,
				ModelVersion:             &mod,
			}, nil
		},
	}

	memStore := storage.NewMemory()
	_, reportSvc, reviewSvc, err := registerReports(app, db, auth, memStore, master, audit, nil, analyzer, nil, clock)
	if err != nil {
		t.Fatal(err)
	}

	_, repACookie := login(t, app, "rep_a", "/")
	_, repBCookie := login(t, app, "rep_b", "/")
	_, reviewerCookie := login(t, app, "reviewer", "/")
	repAID, _ := me(t, app, repACookie)
	repBID, _ := me(t, app, repBCookie)
	reviewerID, _ := me(t, app, reviewerCookie)
	for _, uid := range []string{reviewerID, repAID} {
		if err := db.DB(ctx).Exec("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') ON CONFLICT DO NOTHING RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", uid).Error; err != nil {
			t.Fatal(err)
		}
	}

	var buf bytes.Buffer
	img := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	_ = png.Encode(&buf, img)
	createReport := func(cookie *http.Cookie, title, desc string) string {
		up := mediaUpload(t, app, cookie, origin, buf.Bytes())
		up.want(t, 201, "imageId")
		imgID := reviewJSON[struct{ ImageID string }](t, up).ImageID
		body := fmt.Sprintf(`{"title":%q,"description":%q,"locationName":"Gate","lat":13.85,"lng":100.56,"imageIds":[%q]}`, title, desc, imgID)
		res := send(t, app, "POST", "/api/v1/reports", body, cookie)
		res.want(t, 201, "PENDING_REVIEW")
		return reviewJSON[struct{ ID string }](t, res).ID
	}

	r1 := createReport(repACookie, "Source pipe leak", "Leak at gate")
	r2 := createReport(repBCookie, "Target pipe burst", "Burst at gate")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}

	srcConfirm := fmt.Sprintf(`{"expectedVersion":1,"title":"Source leak","summary":"Leak at gate","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":0,"affectedScope":0,"urgency":0},"departmentIds":[%q],"reportTitle":"Source leak"}`, categories[0], departments[0])
	tgtConfirm := fmt.Sprintf(`{"expectedVersion":1,"title":"Target burst","summary":"Burst at gate","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":[%q],"reportTitle":"Target burst"}`, categories[0], departments[0])
	srcTkt := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r1+"/confirm-new", srcConfirm, reviewerCookie))
	tgtTkt := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r2+"/confirm-new", tgtConfirm, reviewerCookie))

	// repB affected on both (deduped), reviewer affected on source only (transferred).
	for _, pair := range [][2]string{{srcTkt.TicketID, repBID}, {tgtTkt.TicketID, repBID}, {srcTkt.TicketID, reviewerID}} {
		if err := db.DB(ctx).Exec("INSERT INTO ticket_affected_users (ticket_id, user_id, created_at) VALUES (?, ?, now())", pair[0], pair[1]).Error; err != nil {
			t.Fatal(err)
		}
	}

	// Pending vs terminal requested_target_ticket_id hints
	rPendingHint := createReport(repBCookie, "Pending hint", "Still waiting review")
	rRejectedHint := createReport(repBCookie, "Rejected hint", "Should stay null after source delete")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	send(t, app, "POST", "/api/v1/reviewer/reports/"+rRejectedHint+"/reject", `{"expectedVersion":1,"reason":"Not valid"}`, reviewerCookie).want(t, 200, "REJECTED")
	if err := db.DB(ctx).Exec("UPDATE reports SET requested_target_ticket_id = ? WHERE id IN (?, ?)", srcTkt.TicketID, rPendingHint, rRejectedHint).Error; err != nil {
		t.Fatal(err)
	}

	// Mark target's own confirm notification SENT, then seed PENDING (dead link if sent) + SENT logs on source, plus activity evidence object in memStore.
	if err := db.DB(ctx).Exec("UPDATE email_notification_logs SET status = 'SENT', sent_at = now() WHERE ticket_id = ?", tgtTkt.TicketID).Error; err != nil {
		t.Fatal(err)
	}
	srcPendingEmailID := uuid.NewString()
	srcSentEmailID := uuid.NewString()
	for _, row := range []struct {
		id, status string
		sentAt     string
	}{
		{srcPendingEmailID, "PENDING", "NULL"},
		{srcSentEmailID, "SENT", "now()"},
	} {
		q := fmt.Sprintf(`
			INSERT INTO email_notification_logs (id, event_type, ticket_id, report_id, recipient_user_id, recipient_email, subject, body_preview, status, sent_at, created_at)
			VALUES (?, 'WAITING_INFORMATION', ?, ?, ?, 'rep_a@ku.th', 'Need info', 'Please reply', ?, %s, now())
		`, row.sentAt)
		if err := db.DB(ctx).Exec(q, row.id, srcTkt.TicketID, r1, repAID, row.status).Error; err != nil {
			t.Fatal(err)
		}
	}
	const evidenceKey = "activity/source-proof.png"
	if err := memStore.Put(ctx, evidenceKey, "image/png", buf.Bytes()); err != nil {
		t.Fatal(err)
	}
	activityID := uuid.NewString()
	if err := db.DB(ctx).Exec(`
		INSERT INTO public_activity_events (id, ticket_id, type, actor_id, actor_role, department_id, summary, created_at)
		VALUES (?, ?, 'DEPARTMENT_ACTION', ?, 'DEPARTMENT_STAFF', ?, 'Evidence attached', now())
	`, activityID, srcTkt.TicketID, reviewerID, departments[0]).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Exec(`
		INSERT INTO activity_evidence_images (id, activity_event_id, uploaded_by, storage_key, file_name, mime_type, size_bytes, sort_order, expires_at, created_at)
		VALUES (?, ?, ?, ?, 'proof.png', 'image/png', 16, 0, NULL, now())
	`, uuid.NewString(), activityID, reviewerID, evidenceKey).Error; err != nil {
		t.Fatal(err)
	}

	previewBody := fmt.Sprintf(`{"sourceTicketId":%q,"targetTicketId":%q}`, srcTkt.TicketID, tgtTkt.TicketID)
	send(t, app, "POST", "/api/v1/reviewer/tickets/merge/preview", previewBody, repACookie).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	preview := reviewJSON[review.MergeTicketsPreview](t, send(t, app, "POST", "/api/v1/reviewer/tickets/merge/preview", previewBody, reviewerCookie))
	if preview.SuggestedTitle != "Merged: Target burst" || preview.SuggestedSeverity != "CRITICAL" || len(preview.RecommendedDepartmentIDs) != 2 {
		t.Fatalf("unexpected preview: %+v", preview)
	}

	mergeBody := fmt.Sprintf(`{"sourceTicketId":%q,"targetTicketId":%q,"title":"Merged burst","summary":"Combined incident","categoryId":%q,"severityFactors":{"safetyRisk":3,"operationalImpact":0,"affectedScope":0,"urgency":0},"departmentIds":[%q,%q]}`,
		srcTkt.TicketID, tgtTkt.TicketID, categories[0], departments[0], departments[1])
	send(t, app, "POST", "/api/v1/reviewer/tickets/merge", mergeBody, repACookie).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "GET", "/api/v1/reviewer/tickets", "", reviewerCookie).want(t, 200, srcTkt.TicketNumber)
	setReviewerTestCampus(ctx, t, db, reviewerID, "SRC")
	send(t, app, "GET", "/api/v1/reviewer/tickets", "", reviewerCookie).want(t, 200, `"items":[]`)
	send(t, app, "GET", "/api/v1/reviewer/tickets/"+srcTkt.TicketNumber, "", reviewerCookie).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", "/api/v1/reviewer/tickets/merge/preview", previewBody, reviewerCookie).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", "/api/v1/reviewer/tickets/merge", mergeBody, reviewerCookie).want(t, 403, "FORBIDDEN")
	setReviewerTestCampus(ctx, t, db, reviewerID, "BKN")

	if err := db.DB(ctx).Exec("UPDATE tickets SET status='WAITING_INFORMATION' WHERE id=?", srcTkt.TicketID).Error; err != nil {
		t.Fatal(err)
	}
	address := reviewLiveListener(t, app, auth, reviewSvc, db)
	sourceView := reviewLiveStream(ctx, t, address, srcTkt.TicketID, repACookie)

	res := reviewJSON[review.MergeTicketsResult](t, send(t, app, "POST", "/api/v1/reviewer/tickets/merge", mergeBody, reviewerCookie))
	wantLiveTerminal(t, sourceView, `"ticketStatus":"VOIDED"`)
	if res.SourceTicketID != srcTkt.TicketID || res.TargetTicketID != tgtTkt.TicketID || res.TargetStatus != "CONFIRMED" || res.MovedReportCount != 1 || res.MovedAffectedCount != 1 {
		t.Fatalf("unexpected postgres merge result: %+v", res)
	}
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}

	tgtDetail := reviewJSON[review.TicketDetail](t, send(t, app, "GET", "/api/v1/reviewer/tickets/"+tgtTkt.TicketNumber, "", reviewerCookie))
	if tgtDetail.ConfirmedReportCount != 2 || len(tgtDetail.Reports) != 2 || tgtDetail.Title != "Merged burst" || tgtDetail.Severity != "CRITICAL" || len(tgtDetail.Departments) != 2 {
		t.Fatalf("unexpected target ticket after merge: %+v", tgtDetail)
	}
	send(t, app, "GET", "/api/v1/reviewer/tickets/"+srcTkt.TicketNumber, "", reviewerCookie).want(t, 404, "NOT_FOUND")
	var srcCount int64
	if err := db.DB(ctx).Table("tickets").Where("id = ?", srcTkt.TicketID).Count(&srcCount).Error; err != nil || srcCount != 0 {
		t.Fatalf("expected source ticket row deleted, got count=%d (%v)", srcCount, err)
	}
	var pendingTarget, rejectedTarget *string
	if err := db.DB(ctx).Table("reports").Select("requested_target_ticket_id").Where("id = ?", rPendingHint).Scan(&pendingTarget).Error; err != nil || pendingTarget == nil || *pendingTarget != tgtTkt.TicketID {
		t.Fatalf("expected pending hint moved to target %s, got %v (%v)", tgtTkt.TicketID, pendingTarget, err)
	}
	if err := db.DB(ctx).Table("reports").Select("requested_target_ticket_id").Where("id = ?", rRejectedHint).Scan(&rejectedTarget).Error; err != nil || rejectedTarget != nil {
		t.Fatalf("expected rejected report hint cleared to NULL, got %v (%v)", rejectedTarget, err)
	}
	var srcEmailCount int64
	if err := db.DB(ctx).Table("email_notification_logs").Where("ticket_id = ?", srcTkt.TicketID).Count(&srcEmailCount).Error; err != nil || srcEmailCount != 0 {
		t.Fatalf("expected email_notification_logs moved off source ticket, got count=%d (%v)", srcEmailCount, err)
	}
	var pendingLog struct {
		TicketID   string
		Status     string
		RetryCount int
		LastError  *string
	}
	if err := db.DB(ctx).Table("email_notification_logs").Select("ticket_id, status, retry_count, last_error").Where("id = ?", srcPendingEmailID).Scan(&pendingLog).Error; err != nil {
		t.Fatal(err)
	}
	if pendingLog.TicketID != tgtTkt.TicketID || pendingLog.Status != "FAILED" || pendingLog.RetryCount < 3 || pendingLog.LastError == nil {
		t.Fatalf("expected unsent source email log terminated on reparent, got %+v", pendingLog)
	}
	var sentLogStatus string
	if err := db.DB(ctx).Table("email_notification_logs").Select("status").Where("id = ?", srcSentEmailID).Scan(&sentLogStatus).Error; err != nil || sentLogStatus != "SENT" {
		t.Fatalf("expected historical SENT log preserved, got %q (%v)", sentLogStatus, err)
	}
	if delivered, err := (notificationDB.Repository{DB: db}).DeliverNext(ctx, func(context.Context, notification.Delivery) error {
		t.Fatal("DeliverNext must not dispatch terminated source ticket notification")
		return nil
	}); err != nil || delivered {
		t.Fatalf("expected no deliverable outbox rows for merged source, got delivered=%v err=%v", delivered, err)
	}
	if _, err := memStore.Get(ctx, evidenceKey); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("expected cascaded source activity evidence object deleted from storage, got %v", err)
	}
	var affCount int64
	if err := db.DB(ctx).Table("ticket_affected_users").Where("ticket_id = ?", tgtTkt.TicketID).Count(&affCount).Error; err != nil || affCount != 2 {
		t.Fatalf("expected 2 merged affected users, got %d (%v)", affCount, err)
	}
	send(t, app, "POST", "/api/v1/reviewer/tickets/merge", mergeBody, reviewerCookie).want(t, 404, "NOT_FOUND")
	// A second merge removes the only incomplete department from its target.
	r3 := createReport(repACookie, "Another source", "Additional leak")
	r4 := createReport(repBCookie, "Another target", "Additional burst")
	if err := reportSvc.WaitTriage(ctx); err != nil {
		t.Fatal(err)
	}
	source := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r3+"/confirm-new", srcConfirm, reviewerCookie))
	twoDepartments := strings.Replace(tgtConfirm, fmt.Sprintf(`[%q]`, departments[0]), fmt.Sprintf(`[%q,%q]`, departments[0], departments[1]), 1)
	target := reviewJSON[review.ConfirmResult](t, send(t, app, "POST", "/api/v1/reviewer/reports/"+r4+"/confirm-new", twoDepartments, reviewerCookie))
	if err := db.DB(ctx).Exec("UPDATE ticket_department_assignments SET is_completed=true, completed_by=?, completed_at=now() WHERE ticket_id=? AND department_id=?", reviewerID, target.TicketID, departments[0]).Error; err != nil {
		t.Fatal(err)
	}
	purger := testThreadPurger(t, db, memStore, audit)
	reviewSvc.SetThreadPurger(purger)
	sourceKeys := seedThreadRetention(t, db, memStore, source.TicketID, repAID)
	targetKeys := seedThreadRetention(t, db, memStore, target.TicketID, repBID)
	reservedKey := "threads/test/" + uuid.NewString() + ".png"
	if err := db.DB(ctx).Exec(`
		INSERT INTO thread_message_images (ticket_id,uploaded_by,storage_key,file_name,mime_type,size_bytes,expires_at,created_at)
		VALUES (?,?,?,'reserved.png','image/png',11,now(),now())
	`, source.TicketID, reviewerID, reservedKey).Error; err != nil {
		t.Fatal(err)
	}
	resolveMerge := fmt.Sprintf(`{"sourceTicketId":%q,"targetTicketId":%q,"title":"Merged and resolved","summary":"Combined incident","categoryId":%q,"severityFactors":{"safetyRisk":2,"operationalImpact":2,"affectedScope":2,"urgency":2},"departmentIds":[%q]}`, source.TicketID, target.TicketID, categories[0], departments[0])
	send(t, app, "POST", "/api/v1/reviewer/tickets/merge", resolveMerge, reviewerCookie).want(t, 200, "RESOLVED")
	if err := purger.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	var reservationTicket string
	if err := db.DB(ctx).Table("thread_message_images").Where("storage_key=? AND expires_at=created_at", reservedKey).
		Pluck("ticket_id", &reservationTicket).Error; err != nil || reservationTicket != target.TicketID {
		t.Fatalf("merge must preserve the expired reservation on the target, got %q: %v", reservationTicket, err)
	}
	// Simulate an object arriving after the resolved purge ran and the uploader crashed.
	if err := memStore.Put(ctx, reservedKey, "image/png", []byte("late object")); err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Exec(`
		UPDATE thread_message_images SET created_at=now()-interval '2 minutes', expires_at=now()-interval '2 minutes'
		WHERE storage_key=?
	`, reservedKey).Error; err != nil {
		t.Fatal(err)
	}
	if err := purger.PurgeResolvedThreads(ctx); err != nil {
		t.Fatal(err)
	}
	assertThreadRetention(t, db, purger, memStore, target.TicketID, append(targetKeys, reservedKey), true)
	assertThreadRetention(t, db, purger, memStore, source.TicketID, sourceKeys, false)
	if err := reviewSvc.Wait(ctx); err != nil {
		t.Fatal(err)
	}

}
