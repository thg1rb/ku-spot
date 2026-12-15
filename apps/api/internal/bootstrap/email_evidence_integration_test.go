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
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	notification "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type captureEvidenceEmail struct {
	messages chan email.Message
	smtp     email.Sender
}

func (s captureEvidenceEmail) Send(ctx context.Context, msg email.Message) error {
	if s.smtp != nil {
		if err := s.smtp.Send(ctx, msg); err != nil {
			return err
		}
	}
	s.messages <- msg
	return nil
}

func TestProgressAndResolutionEvidencePostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	users := map[string]identity.ExternalIdentity{}
	for _, name := range []string{"reviewer", "reporter", "a", "b", "c", "inactive", "affected"} {
		users[name] = account("evidence-"+name+"@ku.th", name)
	}
	auth, _, master, audit := registerIdentity(app, db, config.Auth{AppBaseURL: origin}, provider{accounts: users}, time.Now)
	objects := storage.NewMemory()
	sender := captureEvidenceEmail{messages: make(chan email.Message, 16)}
	// Optional real transport for an isolated local Mailpit verification.
	if port := os.Getenv("KU_SPOT_TEST_MAILPIT_SMTP_PORT"); port != "" {
		sender.smtp = email.SMTPSender{Settings: config.Email{
			Host: "127.0.0.1", Port: port, From: "evidence-test@ku.th", FromName: "KU Spot",
		}}
	}
	repo := notificationDB.Repository{DB: db}
	notify := notifications.New(repo, sender, origin)
	notify.SetBaseContext(ctx)
	hook := emailHooks{notify}
	operationTime := time.Now().UTC()
	tickets, media := registerTicketOperations(app, db, auth, objects, audit, hook, func() time.Time { return operationTime })
	notify.SetEvidenceReader(activityEvidenceReader{media})
	if _, _, _, err := registerReports(app, db, auth, objects, master, audit, nil, nil, nil, time.Now, hook); err != nil {
		t.Fatal(err)
	}

	execute := func(sql string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	count := func(sql string, args ...any) int {
		t.Helper()
		var n int
		if err := db.DB(ctx).Raw(sql, args...).Scan(&n).Error; err != nil {
			t.Fatal(err)
		}
		return n
	}
	usersID, cookies := map[string]string{}, map[string]*http.Cookie{}
	for name := range users {
		_, cookies[name] = login(t, app, name, "/")
		usersID[name], _ = me(t, app, cookies[name])
	}
	var depts []string
	if err := db.DB(ctx).Raw("SELECT id FROM departments ORDER BY lower(name), id LIMIT 3").Scan(&depts).Error; err != nil || len(depts) != 3 {
		t.Fatalf("select three departments: %v", err)
	}
	for i, name := range []string{"a", "b", "c"} {
		if err := db.WithTx(ctx, func(tx context.Context) error {
			if err := db.DB(tx).Exec("UPDATE users SET department_id=? WHERE id=?", depts[i], usersID[name]).Error; err != nil {
				return err
			}
			return db.DB(tx).Exec("INSERT INTO user_roles(user_id,role) VALUES (?,'DEPARTMENT_STAFF')", usersID[name]).Error
		}); err != nil {
			t.Fatal(err)
		}
	}
	execute("WITH inserted AS (INSERT INTO user_roles(user_id,role) VALUES (?,'REVIEWER') RETURNING user_id, role) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM inserted WHERE role = 'REVIEWER' ON CONFLICT DO NOTHING", usersID["reviewer"])
	execute("UPDATE users SET is_active=false WHERE id=?", usersID["inactive"])
	makeTicket := func(number int, staffCount int) string {
		t.Helper()
		id := uuid.NewString()
		execute(`INSERT INTO tickets(id,ticket_number,title,summary,status,severity,category_id,location_name,lat,lng,confirmed_by,confirmed_at,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
		 VALUES (?,?,'Lighting','Gate','IN_PROGRESS','HIGH',(SELECT id FROM categories LIMIT 1),'Gate',13.85,100.56,?,now(),2,2,2,2,2,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}')`,
			id, fmt.Sprintf("TKT-2026-%05d", number), usersID["reviewer"])
		for _, dept := range depts[:staffCount] {
			execute("INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by) VALUES (?,?,?)", id, dept, usersID["reviewer"])
		}
		for i, name := range []string{"reporter", "reporter", "inactive"} {
			execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,reviewed_at,reviewed_by,ticket_id)
			 VALUES (?,?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,now(),now(),?,?)`,
				fmt.Sprintf("RPT-2026-%05d", number*10+i), usersID[name], usersID["reviewer"], id)
		}
		execute("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES (?,?)", id, usersID["affected"])
		return id
	}
	down := func(wantGuard bool) {
		t.Helper()
		cmd := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations", "down-to", "20261130183000")
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		msg, err := cmd.CombinedOutput()
		if (!wantGuard && err != nil) || (wantGuard && (err == nil || !bytes.Contains(msg, []byte("while department action notifications exist")))) {
			t.Fatalf("Goose down (guard=%v): %v %s", wantGuard, err, strings.ReplaceAll(string(msg), dsn, "[database URL]"))
		}
	}
	down(false)
	migrateUp := func() {
		t.Helper()
		up := exec.CommandContext(ctx, "make", "migrate")
		up.Dir = "../../../.."
		up.Env = append(os.Environ(), "MIGRATION_DATABASE_URL="+dsn)
		if msg, err := up.CombinedOutput(); err != nil {
			t.Fatalf("Goose up: %v %s", err, strings.ReplaceAll(string(msg), dsn, "[database URL]"))
		}
	}
	migrateUp()

	const imagePath = "/api/v1/media/activity-images"
	var raw bytes.Buffer
	if err := png.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 3, 2))); err != nil {
		t.Fatal(err)
	}
	upload := func(name string) string {
		t.Helper()
		res := mediaUploadAt(t, app, cookies[name], origin, imagePath, raw.Bytes())
		res.want(t, 201, "imageId")
		return reviewJSON[struct{ ImageID string }](t, res).ImageID
	}
	ticketPath := func(id string) string { return "/api/v1/tickets/" + id }
	operate := func(id, route, who, field, desc string, images []string, status int, expected string) {
		t.Helper()
		payload, err := json.Marshal(map[string]any{field: desc, "evidenceImageIds": images})
		if err != nil {
			t.Fatal(err)
		}
		send(t, app, "POST", ticketPath(id)+route, string(payload), cookies[who]).want(t, status, expected)
	}
	drain := func() {
		t.Helper()
		timeout, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if err := tickets.Wait(timeout); err != nil {
			t.Fatal(err)
		}
		notify.Wake() //nolint:contextcheck // The outbox runs on its configured worker context.
		if err := notify.Wait(timeout); err != nil {
			t.Fatal(err)
		}
	}
	expect := func(id string, event notification.EventType, imageIDs ...string) {
		t.Helper()
		drain()
		if n := count("SELECT count(*) FROM email_notification_logs WHERE ticket_id=? AND event_type=? AND status='SENT' AND recipient_user_id=?", id, event, usersID["reporter"]); n < 1 {
			t.Fatal("expected a sent outbox row for the active Confirmed Reporter")
		}
		select {
		case msg := <-sender.messages:
			if msg.To != "evidence-reporter@ku.th" || strings.Count(msg.HTMLBody, `<img src="cid:`) != len(imageIDs) ||
				len(msg.InlineImages) != len(imageIDs) || strings.Contains(msg.HTMLBody, "ZgotmplZ") {
				t.Fatalf("unexpected recipient or inline image parts (got %d, want %d)", len(msg.InlineImages), len(imageIDs))
			}
			for i, imageID := range imageIDs {
				img := msg.InlineImages[i]
				cid := "evidence-" + imageID + "@ku-spot.local"
				_, _, err := image.Decode(bytes.NewReader(img.Data))
				if err != nil || img.ContentID != cid || !strings.Contains(msg.HTMLBody, `src="cid:`+cid+`"`) ||
					!strings.Contains(msg.TextBody, origin+imagePath+"/"+imageID) {
					t.Fatalf("incorrect image %d (decode error: %v)", i, err)
				}
			}
			if len(imageIDs) == 0 && strings.Contains(msg.HTMLBody, "รูปภาพประกอบ") {
				t.Fatal("empty gallery was rendered")
			}
			if event == notification.DepartmentAction {
				if !strings.Contains(msg.Subject, "อัปเดตความคืบหน้า") || !strings.Contains(msg.TextBody, "Inspected") ||
					strings.Contains(msg.HTMLBody, "#feedback") {
					t.Fatal("unexpected progress email content")
				}
			} else if !strings.Contains(msg.HTMLBody, "#feedback") {
				t.Fatal("missing resolution feedback link")
			}
		default:
			t.Fatal("worker did not deliver")
		}
		if len(sender.messages) > 0 {
			t.Fatal("duplicate or ineligible recipients received mail")
		}
	}
	single := makeTicket(101, 1)
	one, two := upload("a"), upload("a")
	if _, err := media.ReadBoundActivityImage(ctx, one); err == nil {
		t.Fatal("internal media reader opened a staged image")
	}
	execute("ALTER TABLE email_notification_logs RENAME TO unavailable_outbox")
	operate(single, "/actions", "a", "summary", "Inspected", []string{two, one}, 500, "INTERNAL_ERROR")
	execute("ALTER TABLE unavailable_outbox RENAME TO email_notification_logs")
	if count("SELECT count(*) FROM public_activity_events WHERE ticket_id=?", single) != 0 {
		t.Fatal("failed enqueue did not roll back the activity")
	}
	operate(single, "/actions", "a", "summary", "Inspected", []string{two, one}, 201, "DEPARTMENT_ACTION")
	expect(single, notification.DepartmentAction, two, one)
	if count(`SELECT count(*) FROM email_notification_logs WHERE ticket_id=? AND event_type='DEPARTMENT_ACTION'
		AND payload->>'activitySummary'='Inspected' AND jsonb_exists(payload, 'activityAt') AND jsonb_exists(payload, 'departmentName')
		AND payload->'evidenceImages'->0->>'id'=? AND payload->'evidenceImages'->1->>'id'=?`, single, two, one) != 1 {
		t.Fatal("unexpected department action snapshot")
	}
	operate(single, "/actions", "a", "summary", "Inspected again", []string{}, 201, "DEPARTMENT_ACTION")
	expect(single, notification.DepartmentAction)
	singleImage := upload("a")
	operate(single, "/departments/complete", "a", "note", "Done", []string{singleImage}, 200, "RESOLVED")
	expect(single, notification.Resolved, singleImage)

	together := makeTicket(102, 2)
	stale := upload("b")
	operate(together, "/departments/complete", "b", "note", "Old completion", []string{stale}, 200, "IN_PROGRESS")
	reviewerDepartments := "/api/v1/reviewer/tickets/" + together + "/departments"
	send(t, app, "PUT", reviewerDepartments,
		fmt.Sprintf(`{"departmentIds":[%q]}`, depts[0]), cookies["reviewer"]).want(t, 200, "IN_PROGRESS")
	send(t, app, "PUT", reviewerDepartments,
		fmt.Sprintf(`{"departmentIds":[%q,%q]}`, depts[0], depts[1]), cookies["reviewer"]).want(t, 200, "IN_PROGRESS")
	a1, a2, b1 := upload("a"), upload("a"), upload("b")
	operate(together, "/departments/complete", "b", "note", "Done B", []string{b1}, 200, "IN_PROGRESS")
	operate(together, "/departments/complete", "a", "note", "Done A", []string{a2, a1}, 200, "RESOLVED")
	expect(together, notification.Resolved, a2, a1, b1)

	replace := makeTicket(103, 3)
	keep, removed := upload("a"), upload("b")
	operate(replace, "/departments/complete", "a", "note", "Keep", []string{keep}, 200, "IN_PROGRESS")
	operate(replace, "/departments/complete", "b", "note", "Remove", []string{removed}, 200, "IN_PROGRESS")
	send(t, app, "PUT", "/api/v1/reviewer/tickets/"+replace+"/departments",
		fmt.Sprintf(`{"departmentIds":[%q]}`, depts[0]), cookies["reviewer"]).want(t, 200, "RESOLVED")
	expect(replace, notification.Resolved, keep)

	for _, fixture := range []struct {
		number           int
		replacementImage bool
	}{{104, false}, {105, true}} {
		id := makeTicket(fixture.number, 2)
		oldImage := upload("a")
		operate(id, "/departments/complete", "a", "note", "Old evidence", []string{oldImage}, 200, "IN_PROGRESS")
		send(t, app, "POST", ticketPath(id)+"/departments/undo-complete",
			`{"reason":"Inspect again"}`, cookies["a"]).want(t, 200, "DEPARTMENT_COMPLETION_REVERTED")
		if count("SELECT count(*) FROM email_notification_logs WHERE ticket_id=?", id) != 0 {
			t.Fatal("undo enqueued email")
		}
		newImages := []string{}
		if fixture.replacementImage {
			newImages = append(newImages, upload("a"))
		}
		operate(id, "/departments/complete", "a", "note", "Current evidence", newImages, 200, "IN_PROGRESS")
		operate(id, "/departments/complete", "b", "note", "Done B", []string{}, 200, "RESOLVED")
		expect(id, notification.Resolved, newImages...)
		if count(`SELECT count(*) FROM email_notification_logs WHERE ticket_id=? AND event_type='RESOLVED'
   AND payload::text LIKE ?`, id, "%"+oldImage+"%") != 0 {
			t.Fatal("resolution snapshot included reverted evidence")
		}
	}
	// An address change makes a previously queued progress or resolution row terminal.
	for _, event := range []notification.EventType{notification.DepartmentAction, notification.Resolved} {
		execute(`INSERT INTO email_notification_logs(event_type,ticket_id,recipient_user_id,recipient_email,subject,body_preview)
		 VALUES (?, ?, ?, 'old-address@ku.th', 'Test', ?)`, event, single, usersID["reporter"], origin)
	}
	drain()
	if len(sender.messages) != 0 || count(`SELECT count(*) FROM email_notification_logs WHERE ticket_id=?
		AND last_error='email recipient no longer eligible' AND status='FAILED'`, single) != 2 {
		t.Fatal("address mismatch was not terminal")
	}
	if count(`SELECT count(*) FROM email_notification_logs WHERE recipient_user_id <> ?
		OR jsonb_exists_any(payload, ARRAY['email','realName','studentId'])`, usersID["reporter"]) != 0 {
		t.Fatal("ineligible recipient or private field leaked into evidence notifications")
	}

	downgrade := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations", "down-to", "20261204044402")
	downgrade.Dir = "../.."
	downgrade.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
	if output, err := downgrade.CombinedOutput(); err == nil || !bytes.Contains(output, []byte("while department completion undo events exist")) {
		t.Fatalf("undo history migration guard: %v %s", err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
	}
	execute("DELETE FROM public_activity_events WHERE type = 'DEPARTMENT_COMPLETION_REVERTED'")
	down(true)
}
