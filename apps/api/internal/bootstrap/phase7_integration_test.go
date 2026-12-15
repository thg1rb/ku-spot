package bootstrap

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	feedbackHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/inbound/http"
	feedbackDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/outbound/postgres"
	feedback "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/application"
	feedbackDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	mediaHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/inbound/http"
	mediaDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/outbound/postgres"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	notification "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/templates"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadMemory "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/memory"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type failingEmail struct{}

func (failingEmail) Send(context.Context, email.Message) error { return errors.New("SMTP failure") }

func TestPhase7MigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	for _, step := range []struct {
		args    []string
		present bool
	}{{[]string{"down-to", "20261129110647"}, false}, {[]string{"up"}, true}} {
		cmd := exec.CommandContext(t.Context(), "go", append([]string{"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations"}, step.args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, strings.ReplaceAll(string(out), dsn, "[database URL]"))
		}
		for _, table := range []string{"thread_messages", "feedback_submissions", "email_notification_logs"} {
			if db.DB(t.Context()).Migrator().HasTable(table) != step.present {
				t.Fatalf("%s after migration %v", table, step.args)
			}
		}
	}
}

type observedThreadNotifications struct {
	*notifications.Service
	wakes int
}

func (n *observedThreadNotifications) Wake() {
	n.wakes++
	n.Service.Wake()
}

func TestPhase7HTTPPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	origin := "http://localhost:3000"
	users := map[string]identity.ExternalIdentity{}
	for _, name := range []string{"reviewer", "reporter", "second", "staff", "outsider", "admin", "inactive", "affected"} {
		users[name] = account(name+"@ku.th", name)
	}
	now := time.Now().UTC().Truncate(time.Second)
	clock := func() time.Time { return now }
	auth, _, _, audit := registerIdentity(app, db, config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}, provider{accounts: users}, clock)
	outbox := notificationDB.Repository{DB: db}
	notify := notifications.New(outbox, failingEmail{}, origin)
	objects := &failDeleteStore{MemoryStore: storage.NewMemory()}
	tickets, _ := registerTicketOperations(app, db, auth, objects, audit, emailHooks{notify}, clock)
	repo := ticketDB.New(db)
	feedbackService := feedback.Service{Store: feedbackDB.Repository{Repository: repo, Connection: db}, Audit: audit}
	tickets.SetFeedbackReader(feedbackService)
	api := app.Group("/api/v1")
	threadNotifications := &observedThreadNotifications{Service: notify}
	threadRepo := threadsDB.Repository{Repository: repo, Connection: db}
	hub := threadMemory.NewHub()
	threadService := threads.Service{Live: hub, Store: threadRepo, Audit: audit, Notifications: threadNotifications, Now: clock}
	images := media.NewThreadImages(mediaDB.ThreadRepository{Connection: db}, objects, &threadService, clock)
	threadService.Images = images
	purger := threads.NewPurger(threadRepo, images, audit)
	purger.SetBaseContext(ctx)
	tickets.SetThreadHooks(&threadService, purger)
	threadsHTTP.Register(api, threadService, auth)
	threadsHTTP.RegisterEvents(api, threads.LiveReader{Thread: threadService, Cursors: threadRepo}, hub, auth)
	tickets.SetThreadPublisher(hub.Publish)
	mediaHTTP.RegisterThread(api, images, auth)
	feedbackHTTP.Register(api, feedbackService, auth)
	analyticsHTTP.Register(api, analytics.Service{Store: analyticsDB.Repository{DB: db}}, auth)
	execute := func(sql string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	cookies := map[string]*http.Cookie{}
	ids := map[string]string{}
	for name := range users {
		_, cookies[name] = login(t, app, name, "/")
		ids[name], _ = me(t, app, cookies[name])
	}
	var depts []string
	var category string
	if err := db.DB(ctx).Table("departments").Order("id").Pluck("id", &depts).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Raw("SELECT id FROM categories ORDER BY id LIMIT 1").Scan(&category).Error; err != nil {
		t.Fatal(err)
	}
	for name, department := range map[string]string{"staff": depts[0], "outsider": depts[1]} {
		if err := db.WithTx(ctx, func(tx context.Context) error {
			if err := db.DB(tx).Exec("UPDATE users SET department_id=? WHERE id=?", department, ids[name]).Error; err != nil {
				return err
			}
			return db.DB(tx).Exec("INSERT INTO user_roles(user_id,role) VALUES (?,'DEPARTMENT_STAFF')", ids[name]).Error
		}); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"reporter", "reviewer", "staff"} {
		execute("WITH inserted AS (INSERT INTO user_roles(user_id,role) VALUES (?,'REVIEWER') RETURNING user_id, role) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM inserted WHERE role = 'REVIEWER' ON CONFLICT DO NOTHING", ids[name])
	}
	execute("UPDATE users SET is_active=false WHERE id=?", ids["inactive"])
	makeTicket := func(n int, confirmed time.Time, dept string) string {
		id := uuid.NewString()
		execute(`INSERT INTO tickets(id,ticket_number,title,summary,status,severity,category_id,location_name,lat,lng,confirmed_by,confirmed_at,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
  VALUES (?,?,'Lighting','Gate','CONFIRMED','HIGH',?,'Gate',13.85,100.56,?,?,2,2,2,2,2,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}')`, id, fmt.Sprintf("TKT-2026-%05d", n), category, ids["reviewer"], confirmed)
		execute("INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by) VALUES (?,?,?)", id, dept, ids["reviewer"])
		return id
	}
	id := makeTicket(1, now.Add(-2*time.Hour), depts[0])
	olderTicket := makeTicket(2, now.Add(-10*24*time.Hour), depts[1])
	makeTicket(3, now.Add(-45*24*time.Hour), depts[1])
	reportID := uuid.NewString()
	for index, report := range []string{reportID, uuid.NewString()} {
		execute(`INSERT INTO reports(id,report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,reviewed_at,reviewed_by,ticket_id)
  VALUES (?,?,?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,?,?,?,?)`, report, fmt.Sprintf("RPT-2026-%05d", index+1), ids["reporter"],
			now.Add(-3*time.Hour), now.Add(-2*time.Hour), ids["reviewer"], id)
	}
	execute("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES (?,?)", id, ids["affected"])
	path := "/api/v1/tickets/" + id
	public := "/api/v1/campus/tickets/TKT-2026-00001"
	thread := path + "/thread"
	body := `{"body":"PRIVATE_QUESTION"}`
	testLiveAdmission(t, app, thread, cookies)
	send(t, app, "GET", thread, "").want(t, 401, "UNAUTHENTICATED")
	for _, name := range []string{"admin", "outsider", "affected", "inactive"} {
		send(t, app, "GET", thread, "", cookies[name]).want(t, 403, "THREAD_ACCESS_DENIED")
	}
	execute("UPDATE sessions SET revoked_at=now() WHERE user_id=?", ids["inactive"])
	send(t, app, "GET", thread, "", cookies["inactive"]).want(t, 401, "UNAUTHENTICATED")
	for _, name := range []string{"staff", "reporter"} {
		send(t, app, "GET", thread, "", cookies[name]).want(t, 200, `"canView":false`)
		send(t, app, "POST", thread+"/messages", body, cookies[name]).want(t, 409, "THREAD_READ_ONLY")
	}
	send(t, app, "POST", thread+"/request-info", "", cookies["reporter"]).want(t, 403, "THREAD_ACCESS_DENIED")
	execute("ALTER TABLE email_notification_logs RENAME TO temporarily_unavailable_outbox")
	send(t, app, "POST", thread+"/request-info", "", cookies["staff"]).want(t, 500, "INTERNAL_ERROR")
	execute("ALTER TABLE temporarily_unavailable_outbox RENAME TO email_notification_logs")
	send(t, app, "GET", thread, "", cookies["staff"]).want(t, 200, `"ticketStatus":"CONFIRMED"`)
	send(t, app, "POST", thread+"/request-info", "", cookies["staff"]).want(t, 201, `"authorRole":"DEPARTMENT_STAFF"`)
	send(t, app, "POST", thread+"/request-info", "", cookies["reviewer"]).want(t, 403, "THREAD_ACCESS_DENIED")
	send(t, app, "POST", thread+"/messages", `{"body":"PRIVATE_REPLY"}`, cookies["reporter"]).want(t, 201, `"authorRole":"REPORTER"`)
	send(t, app, "GET", thread, "", cookies["reviewer"]).want(t, 403, "THREAD_ACCESS_DENIED")
	send(t, app, "POST", thread+"/messages", body, cookies["reviewer"]).want(t, 403, "THREAD_ACCESS_DENIED")
	send(t, app, "GET", thread, "", cookies["staff"]).want(t, 200, "PRIVATE_REPLY")
	send(t, app, "POST", thread+"/request-info", "", cookies["staff"]).want(t, 409, "TRANSITION_FORBIDDEN")
	var jpegBytes bytes.Buffer
	if err := jpeg.Encode(&jpegBytes, image.NewRGBA(image.Rect(0, 0, 2, 2)), nil); err != nil {
		t.Fatal(err)
	}
	stage := func(name string) string {
		t.Helper()
		res := mediaUploadAt(t, app, cookies[name], origin, thread+"/images", jpegBytes.Bytes())
		res.want(t, 201, "previewUrl")
		var image struct {
			ID string `json:"imageId"`
		}
		if err := json.Unmarshal(res.body, &image); err != nil {
			t.Fatal(err)
		}
		return image.ID
	}
	mediaUploadAt(t, app, cookies["reporter"], origin, thread+"/images", []byte{255, 216, 255, 0}).want(t, 400, "INVALID_MEDIA_FORMAT")
	mediaUploadAt(t, app, cookies["reporter"], origin, thread+"/images", make([]byte, 5*1024*1024+1)).want(t, 400, "MEDIA_TOO_LARGE")
	mediaUploadAt(t, app, cookies["outsider"], origin, thread+"/images", jpegBytes.Bytes()).want(t, 403, "THREAD_ACCESS_DENIED")
	execute("UPDATE tickets SET status='WAITING_INFORMATION' WHERE id=?", olderTicket)
	mediaUploadAt(t, app, cookies["reviewer"], origin, thread+"/images", jpegBytes.Bytes()).want(t, 403, "THREAD_ACCESS_DENIED")
	execute("INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by) VALUES (?,?,?)", olderTicket, depts[0], ids["reviewer"])
	cross := mediaUploadAt(t, app, cookies["staff"], origin, "/api/v1/tickets/"+olderTicket+"/thread/images", jpegBytes.Bytes())
	cross.want(t, 201, "previewUrl")
	var crossImage struct {
		ID string `json:"imageId"`
	}
	if err := json.Unmarshal(cross.body, &crossImage); err != nil {
		t.Fatal(err)
	}
	send(t, app, "POST", thread+"/messages", fmt.Sprintf(`{"imageIds":[%q]}`, crossImage.ID), cookies["staff"]).want(t, 422, "VALIDATION_ERROR")
	execute("UPDATE tickets SET status='CONFIRMED' WHERE id=?", olderTicket)
	execute("DELETE FROM ticket_department_assignments WHERE ticket_id=? AND department_id=?", olderTicket, depts[0])
	imageID := stage("reporter")
	mediaPath := "/api/v1/media/thread-images/" + imageID
	send(t, app, "GET", mediaPath, "", cookies["reviewer"]).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", mediaPath, "").want(t, 404, "NOT_FOUND")
	send(t, app, "POST", thread+"/messages", "{}", cookies["reporter"]).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "POST", thread+"/messages", fmt.Sprintf(`{"imageIds":[%q]}`, imageID), cookies["staff"]).want(t, 422, "VALIDATION_ERROR")
	address := liveListener(t, app, hub.Close)
	var lastID string
	if err := db.DB(ctx).Raw("SELECT id FROM thread_messages WHERE ticket_id=? ORDER BY created_at DESC,id DESC LIMIT 1", id).Scan(&lastID).Error; err != nil {
		t.Fatal(err)
	}
	stream := openLive(ctx, t, address+thread+"/events?afterId=ignored", cookies["staff"], lastID)
	testLiveLimit(t, app, address, thread, lastID, cookies["staff"])
	unknown := openLive(ctx, t, address+thread+"/events", cookies["reporter"], uuid.NewString())
	wantLiveTerminal(t, unknown, "event: resync")
	send(t, app, "POST", thread+"/messages", fmt.Sprintf(`{"imageIds":[%q]}`, imageID), cookies["reporter"]).want(t, 201, "USER_MESSAGE")
	frame := liveFrame(t, stream)
	if !strings.Contains(frame, "event: message.created") || !strings.Contains(frame, imageID) ||
		strings.Contains(frame, "email") || strings.Contains(frame, "realName") || strings.Contains(frame, "storageKey") {
		t.Fatalf("unexpected private message frame: %s", frame)
	}
	replay := openLive(ctx, t, address+thread+"/events?afterId="+lastID, cookies["reporter"], "")
	if caughtUp := liveFrame(t, replay); caughtUp != frame {
		t.Fatalf("unexpected catch-up frame: %s", caughtUp)
	}

	for _, name := range []string{"admin", "outsider", "affected", "reviewer"} {
		send(t, app, "GET", mediaPath, "", cookies[name]).want(t, 404, "NOT_FOUND")
	}
	gotImage := send(t, app, "GET", mediaPath, "", cookies["staff"])
	gotImage.want(t, 200, "")
	if gotImage.Header.Get("Cache-Control") != "private, no-store" || gotImage.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("private image headers missing")
	}
	more := make([]string, 0, 5)
	for range 5 {
		more = append(more, stage("staff"))
	}
	invalidIDs, _ := json.Marshal(append(append([]string{}, more...), imageID))
	send(t, app, "POST", thread+"/messages", fmt.Sprintf(`{"imageIds":%s}`, invalidIDs), cookies["staff"]).want(t, 422, "VALIDATION_ERROR")
	payload, _ := json.Marshal(more)
	send(t, app, "POST", thread+"/messages", fmt.Sprintf(`{"body":"Extra context","imageIds":%s}`, payload), cookies["staff"]).want(t, 201, "Extra context")
	expiredID := stage("reporter")
	execute("UPDATE thread_message_images SET expires_at=? WHERE id=?", now.Add(-time.Minute), expiredID)
	if removed, err := images.PurgeExpiredThreadImages(ctx); err != nil || removed != 1 {
		t.Fatalf("expiry removed %d: %v", removed, err)
	}
	send(t, app, "GET", "/api/v1/media/thread-images/"+expiredID, "", cookies["reporter"]).want(t, 404, "NOT_FOUND")
	reservationID := stage("reporter")
	execute("UPDATE thread_message_images SET expires_at=created_at WHERE id=?", reservationID)
	send(t, app, "GET", "/api/v1/media/thread-images/"+reservationID, "", cookies["reporter"]).want(t, 404, "NOT_FOUND")
	send(t, app, "POST", thread+"/messages", fmt.Sprintf(`{"imageIds":[%q]}`, reservationID), cookies["reporter"]).want(t, 422, "VALIDATION_ERROR")
	if removed, err := images.PurgeExpiredThreadImages(ctx); err != nil || removed != 0 {
		t.Fatalf("expiry must retain the recent reservation, removed %d: %v", removed, err)
	}
	execute("UPDATE thread_message_images SET created_at=?, expires_at=? WHERE id=?", now.Add(-time.Minute), now.Add(-time.Minute), reservationID)
	if removed, err := images.PurgeExpiredThreadImages(ctx); err != nil || removed != 1 {
		t.Fatalf("expiry must recover the abandoned reservation, removed %d: %v", removed, err)
	}
	stagedID := stage("reporter")
	var keys []string
	if err := db.DB(ctx).Table("thread_message_images").Where("ticket_id=?", id).Pluck("storage_key", &keys).Error; err != nil {
		t.Fatal(err)
	}
	send(t, app, "POST", path+"/resume", "", cookies["staff"]).want(t, 200, "IN_PROGRESS")
	for _, subscriber := range []*bufio.Reader{stream, replay} {
		frame := liveFrame(t, subscriber)
		if strings.Contains(frame, "Extra context") {
			frame = liveFrame(t, subscriber)
		}
		if !strings.Contains(frame, "event: thread.state_changed") || !strings.Contains(frame, "SESSION_CLOSED") {
			t.Fatalf("unexpected Resume frame: %s", frame)
		}
		requireClosedStream(t, subscriber)
	}
	send(t, app, "GET", thread+"/events", "", cookies["staff"]).want(t, 409, "THREAD_READ_ONLY")

	send(t, app, "GET", thread, "", cookies["reporter"]).want(t, 200, "SESSION_CLOSED")
	send(t, app, "GET", mediaPath, "", cookies["reporter"]).want(t, 200, "")
	send(t, app, "GET", "/api/v1/media/thread-images/"+stagedID, "", cookies["reporter"]).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", thread, "", cookies["reporter"]).want(t, 200, `"canPost":false`)
	send(t, app, "POST", thread+"/messages", body, cookies["staff"]).want(t, 409, "THREAD_READ_ONLY")
	detail := send(t, app, "GET", public, "", cookies["outsider"])
	detail.want(t, 200, "ขอข้อมูลเพิ่มเติมจากผู้แจ้งปัญหา")
	if strings.Count(string(detail.body), "ขอข้อมูลเพิ่มเติมจากผู้แจ้งปัญหา") != 1 {
		t.Fatal("expected one public request activity")
	}
	if strings.Contains(string(detail.body), "PRIVATE_") {
		t.Fatal("private thread leaked")
	}
	ratings := `{"ratings":{"speed":"DISSATISFIED","quality":"DISSATISFIED","communication":"SATISFIED","overall":"SATISFIED"},"reasons":{"speed":["SLOW_START","SLOW_START"],"quality":["OTHER","NOT_FIXED"]},"comment":"PRIVATE_FEEDBACK"}`
	send(t, app, "POST", path+"/feedback", ratings, cookies["reporter"]).want(t, 409, "TRANSITION_FORBIDDEN")
	objects.fail = true
	send(t, app, "POST", path+"/departments/complete", `{"note":"Completed lamp repair"}`, cookies["staff"]).want(t, 200, "RESOLVED")
	send(t, app, "GET", mediaPath, "", cookies["reporter"]).want(t, 404, "NOT_FOUND")
	if err := purger.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	var retained int64
	if err := db.DB(ctx).Table("thread_message_images").Where("ticket_id=?", id).Count(&retained).Error; err != nil || retained != int64(len(keys)) {
		t.Fatalf("storage outage should retain all image rows, got %d: %v", retained, err)
	}
	objects.fail = false
	if err := objects.Delete(ctx, keys[0]); err != nil {
		t.Fatal(err)
	}
	if err := purger.PurgeResolvedThreads(ctx); err != nil {
		t.Fatal(err)
	}
	if err := purger.PurgeResolvedThreads(ctx); err != nil {
		t.Fatal(err)
	}
	for _, key := range keys {
		if _, err := objects.Get(ctx, key); !errors.Is(err, media.ErrObjectNotFound) {
			t.Fatalf("resolved image still exists: %v", err)
		}
	}
	var purges int64
	if err := db.DB(ctx).Table("audit_logs").Where("entity_id = ? AND action = 'PURGE_RESOLVED_THREAD'", id).Count(&purges).Error; err != nil || purges != 1 {
		t.Fatalf("expected one purge audit, got %d: %v", purges, err)
	}
	send(t, app, "GET", thread, "", cookies["reporter"]).want(t, 200, `"messages":[]`)
	send(t, app, "POST", thread+"/request-info", "", cookies["staff"]).want(t, 409, "TRANSITION_FORBIDDEN")
	send(t, app, "POST", thread+"/messages", body, cookies["reporter"]).want(t, 409, "THREAD_READ_ONLY")
	send(t, app, "POST", path+"/feedback", ratings, cookies["affected"]).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", path+"/feedback", ratings, cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	for _, invalid := range []string{
		strings.Replace(ratings, `"speed":"DISSATISFIED"`, `"speed":4`, 1),
		strings.Replace(ratings, `"speed":["SLOW_START","SLOW_START"]`, `"speed":[]`, 1),
		strings.Replace(ratings, `"speed":["SLOW_START","SLOW_START"]`, `"speed":["NOT_FIXED"]`, 1),
	} {
		send(t, app, "POST", path+"/feedback", invalid, cookies["reporter"]).want(t, 422, "VALIDATION_ERROR")
	}
	before := send(t, app, "GET", public, "", cookies["reporter"])
	before.want(t, 200, `"viewerCanSubmitFeedback":true`)
	before.want(t, 200, `"viewerFeedback":null`)
	if before.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("feedback eligibility response is cacheable")
	}
	var attempts [2]response
	var wg sync.WaitGroup
	for i := range attempts {
		wg.Go(func() {
			attempts[i] = send(t, app, "POST", path+"/feedback", ratings, cookies["reporter"])
		})
	}
	wg.Wait()
	created, duplicate := attempts[0], attempts[1]
	if created.StatusCode == 409 {
		created, duplicate = duplicate, created
	}
	created.want(t, 201, `"satisfactionRate":100`)
	created.want(t, 201, `"speed":["SLOW_START"]`)
	created.want(t, 201, `"quality":["NOT_FIXED","OTHER"]`)
	duplicate.want(t, 409, "FEEDBACK_ALREADY_SUBMITTED")
	if created.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("private POST response is cacheable")
	}
	var result feedback.Result
	if err := json.Unmarshal(created.body, &result); err != nil {
		t.Fatal(err)
	}
	edit := `{"ratings":{"speed":"SATISFIED","quality":"SATISFIED","communication":"SATISFIED","overall":"DISSATISFIED"},"comment":"CHANGED_PRIVATE_FEEDBACK"}`
	send(t, app, "POST", path+"/feedback", edit, cookies["reporter"]).want(t, 409, "FEEDBACK_ALREADY_SUBMITTED")
	// Exercise the database constraint independently of the service lock and duplicate lookup.
	if _, err := feedbackService.Store.Create(ctx, id, ids["reporter"], feedbackDomain.Input{}); !errors.Is(err, feedbackDomain.ErrAlreadySubmitted) {
		t.Fatalf("duplicate insert should return the feedback-specific conflict, got %v", err)
	}
	for _, cookie := range [][]*http.Cookie{{cookies["outsider"]}, {cookies["staff"]}, {cookies["second"]}} {
		detail = send(t, app, "GET", public, "", cookie...)
		detail.want(t, 200, `"viewerFeedback":null`)
		detail.want(t, 200, `"viewerCanSubmitFeedback":false`)
		for _, private := range []string{"PRIVATE_FEEDBACK", ids["reporter"], "dissatisfactionReasons", "NOT_FIXED", "reporterId"} {
			if strings.Contains(string(detail.body), private) {
				t.Fatalf("individual feedback leaked: %s", detail.body)
			}
		}
	}
	own := send(t, app, "GET", public, "", cookies["reporter"])
	own.want(t, 200, "PRIVATE_FEEDBACK")
	own.want(t, 200, `"viewerCanSubmitFeedback":false`)
	var read struct {
		ViewerFeedback    feedbackDomain.Submission
		FeedbackAggregate feedbackDomain.Aggregate
	}
	if err := json.Unmarshal(own.body, &read); err != nil || !reflect.DeepEqual(read.ViewerFeedback, result.Submission) ||
		!reflect.DeepEqual(read.FeedbackAggregate, result.Aggregate) {
		t.Fatalf("duplicate submission changed the private receipt or aggregate: %s, err = %v", own.body, err)
	}
	own.want(t, 200, `"quality":["NOT_FIXED","OTHER"]`)
	if own.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("private GET response is cacheable")
	}
	var auditDetails []string
	if err := db.DB(ctx).Raw(`SELECT action || ':' || details::text FROM audit_logs WHERE entity_id=? AND action IN ('SUBMIT_FEEDBACK','UPDATE_FEEDBACK')`, id).
		Scan(&auditDetails).Error; err != nil || len(auditDetails) != 1 {
		t.Fatalf("missing feedback audit details: %v, %v", auditDetails, err)
	}
	for _, details := range auditDetails {
		var fields map[string]string
		action, details, _ := strings.Cut(details, ":")
		if err := json.Unmarshal([]byte(details), &fields); action != "SUBMIT_FEEDBACK" || err != nil || len(fields) != 1 || fields["feedbackId"] != result.Submission.ID {
			t.Fatalf("unexpected feedback audit details: %s", details)
		}
	}

	// The two confirmation events target the Report author even when other Reports are attached.
	for _, event := range []notification.EventType{notification.ConfirmedNew, notification.ConfirmedExisting} {
		if err := outbox.Enqueue(ctx, notification.Event{Type: event, TicketID: id, ReportID: reportID}, origin); err != nil {
			t.Fatal(err)
		}
	}
	wait := func() {
		t.Helper()
		drain, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if err := notify.Wait(drain); err != nil {
			t.Fatal(err)
		}
	}
	notify.Wake()
	wait()
	var rows []struct {
		EventType, RecipientUserID, Subject, Status, Snapshot string
		RetryCount                                            int
		LastError                                             *string
	}
	loadRows := func() {
		t.Helper()
		if err := db.DB(ctx).Table("email_notification_logs").Select("*, payload::text AS snapshot").Order("event_type").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		if len(rows) != 4 {
			t.Fatalf("expected one row per event, got %d", len(rows))
		}
		for _, r := range rows {
			if r.RecipientUserID != ids["reporter"] || !strings.HasPrefix(r.Subject, "[KU Spot] ") || r.Status != "FAILED" || r.LastError == nil {
				t.Fatalf("bad outbox row: %+v", r)
			}
			if strings.Contains(r.Snapshot, "PRIVATE_FEEDBACK") || strings.Contains(r.Snapshot, "NOT_FIXED") {
				t.Fatal("individual feedback leaked in outbox")
			}
			switch r.EventType {
			case "WAITING_INFORMATION":
				for _, field := range []string{"openedAt", "DEPARTMENT_STAFF", "authorDepartment", "#thread"} {
					if !strings.Contains(r.Snapshot, field) {
						t.Errorf("thread snapshot missing %s", field)
					}
				}
			case "RESOLVED":
				if !strings.Contains(r.Snapshot, "Completed lamp repair") || !strings.Contains(r.Snapshot, "#feedback") {
					t.Errorf("missing resolution details: %s", r.Snapshot)
				}
			}
			if *r.LastError != "email sender rejected delivery" {
				t.Errorf("expected sanitized transport failure, got %s", *r.LastError)
			}
		}
	}
	loadRows()
	for _, elapsed := range []string{"30 seconds", "2 minutes", "4 minutes"} {
		execute("UPDATE email_notification_logs SET last_attempt_at=now()-CAST(? AS interval)", elapsed)
		notify.Wake()
		wait()
		loadRows()
		expected := 1
		if elapsed != "30 seconds" {
			expected = 2
		}
		for _, row := range rows {
			if row.RetryCount != expected {
				t.Fatalf("retry count after %s = %d, want %d", elapsed, row.RetryCount, expected)
			}
		}
	}
	for range 2 {
		execute("UPDATE email_notification_logs SET last_attempt_at=now()-interval '6 minutes'")
		notify.Wake()
		wait()
	}
	loadRows()
	for _, r := range rows {
		if r.RetryCount != 3 {
			t.Fatalf("retry count %d", r.RetryCount)
		}
	}

	// DeliverNext must release its row lock before invoking SMTP I/O while keeping the claimed row
	// hidden from concurrent workers until delivery completes.
	if err := outbox.Enqueue(ctx, notification.Event{Type: notification.Resolved, TicketID: id}, origin); err != nil {
		t.Fatal(err)
	}
	execute("UPDATE email_notification_logs SET payload='{}' WHERE status='PENDING'")
	delivered, err := outbox.DeliverNext(ctx, func(sendCtx context.Context, msg notification.Delivery) error {
		plain, rich, err := templates.Render(msg.EventType, msg.Subject, msg.BodyPreview, msg.Payload)
		if err != nil || !strings.Contains(rich, "KU Spot") || !strings.Contains(plain, "/tickets/TKT-2026-00001") {
			t.Fatal("legacy row did not render with the shared layout and its original link")
		}
		var lockedID string
		if lockErr := db.WithTx(sendCtx, func(tx context.Context) error {
			return db.DB(tx).Raw("SELECT id FROM email_notification_logs WHERE id=? FOR UPDATE NOWAIT", msg.ID).Scan(&lockedID).Error
		}); lockErr != nil || lockedID != msg.ID {
			t.Fatalf("expected row lock to be released during SMTP I/O, got id=%q err=%v", lockedID, lockErr)
		}
		concurrentFound, concurrentErr := outbox.DeliverNext(sendCtx, func(context.Context, notification.Delivery) error {
			t.Fatal("claimed row must not be delivered concurrently by another worker")
			return nil
		})
		if concurrentErr != nil || concurrentFound {
			t.Fatalf("expected concurrent DeliverNext to skip claimed row, got found=%v err=%v", concurrentFound, concurrentErr)
		}
		return nil
	})
	if err != nil || !delivered {
		t.Fatalf("expected fresh outbox row to deliver, got delivered=%v err=%v", delivered, err)
	}
	var sentCount int64
	if err := db.DB(ctx).Table("email_notification_logs").Where("status='SENT'").Count(&sentCount).Error; err != nil || sentCount != 1 {
		t.Fatalf("expected 1 SENT outbox row, got %d err=%v", sentCount, err)
	}

	send(t, app, "GET", "/api/v1/admin/analytics", "", cookies["staff"]).want(t, 403, "FORBIDDEN")
	send(t, app, "GET", "/api/v1/admin/analytics?period=bad", "", cookies["admin"]).want(t, 400, "INVALID_REQUEST")
	send(t, app, "GET", "/api/v1/admin/analytics?departmentQ=%00", "", cookies["admin"]).want(t, 400, "INVALID_REQUEST")
	send(t, app, "GET", "/api/v1/department/analytics", "", cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	department := send(t, app, "GET", "/api/v1/department/analytics", "", cookies["staff"])
	department.want(t, 200, "TKT-2026-00001")
	if strings.Contains(string(department.body), "TKT-2026-00002") {
		t.Fatal("department scope leaked")
	}
	for period, expected := range map[string]int{"7d": 1, "30d": 2, "all": 3} {
		response := send(t, app, "GET", "/api/v1/admin/analytics?period="+period+"&departmentQ=no-match", "", cookies["admin"])
		response.want(t, 200, `"departmentPerformance":[]`)
		var result struct {
			Summary     struct{ TicketCount, ReportCount, AffectedUserCount int }
			TimeMetrics struct {
				AvgReviewTimeMs, AvgResolutionTimeMs, AvgTotalLeadTimeMs float64
				AvgAgingMs                                               *float64
			}
			Satisfaction feedbackDomain.Aggregate
		}
		if err := json.Unmarshal(response.body, &result); err != nil {
			t.Fatal(err)
		}
		if result.Summary.TicketCount != expected || result.Summary.ReportCount != 2 || result.Summary.AffectedUserCount != 1 ||
			result.TimeMetrics.AvgReviewTimeMs != 3600000 || result.TimeMetrics.AvgResolutionTimeMs != 7200000 ||
			result.TimeMetrics.AvgTotalLeadTimeMs != 10800000 || (result.TimeMetrics.AvgAgingMs != nil) != (expected > 1) ||
			result.Satisfaction.Count != 1 || result.Satisfaction.SatisfiedCount != 1 || result.Satisfaction.SatisfactionRate == nil ||
			*result.Satisfaction.SatisfactionRate != 100 || result.Satisfaction.Dimensions.Speed.DissatisfiedCount != 1 {
			t.Fatalf("unexpected analytics %s", response.body)
		}
	}

	for _, snapshot := range []response{
		department,
		send(t, app, "GET", "/api/v1/admin/analytics", "", cookies["admin"]),
	} {
		snapshot.want(t, 200, "dissatisfactionReasons")
		var analytics struct {
			Satisfaction struct {
				feedbackDomain.Aggregate
				DissatisfactionReasons []struct {
					Dimension, ReasonCode string
					Count                 int
				}
			}
			DepartmentPerformance []struct {
				DepartmentID     string
				FeedbackCount    int
				SatisfactionRate *float64
			}
		}
		if err := json.Unmarshal(snapshot.body, &analytics); err != nil {
			t.Fatal(err)
		}
		reasons := analytics.Satisfaction.DissatisfactionReasons
		if len(reasons) != 3 || reasons[0].Dimension != "quality" || reasons[0].ReasonCode != "NOT_FIXED" ||
			reasons[1].ReasonCode != "OTHER" || reasons[2].Dimension != "speed" || reasons[2].ReasonCode != "SLOW_START" ||
			reasons[0].Count != 1 || reasons[1].Count != 1 || reasons[2].Count != 1 {
			t.Fatalf("incorrect analytics reasons: %s", snapshot.body)
		}
		for _, row := range analytics.DepartmentPerformance {
			if row.DepartmentID == depts[0] && (row.FeedbackCount != 1 || row.SatisfactionRate == nil || *row.SatisfactionRate != 100) {
				t.Fatalf("incorrect department feedback metrics: %s", snapshot.body)
			}
		}
		for _, private := range []string{"PRIVATE_FEEDBACK", ids["reporter"], "reporterId", "CHANGED_PRIVATE_FEEDBACK"} {
			if strings.Contains(string(snapshot.body), private) {
				t.Fatalf("unexpected analytics field: %s", snapshot.body)
			}
		}
	}
	send(t, app, "GET", "/api/v1/department/analytics", "", cookies["outsider"]).want(t, 200, `"dissatisfactionReasons":[]`)

	// Add feedback outside the seven-day cutoff and the current department.
	execute("UPDATE tickets SET status='RESOLVED', resolved_at=confirmed_at+interval '1 hour' WHERE id=?", olderTicket)
	execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,reviewed_at,reviewed_by,ticket_id)
 VALUES ('RPT-2026-00009',?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,?,?,?,?)`,
		ids["second"], now.Add(-11*24*time.Hour), now.Add(-10*24*time.Hour), ids["reviewer"], olderTicket)
	older := `{"ratings":{"speed":"DISSATISFIED","quality":"SATISFIED","communication":"SATISFIED","overall":"DISSATISFIED"},"reasons":{"speed":["SLOW_REVIEW"]}}`
	send(t, app, "POST", "/api/v1/tickets/"+olderTicket+"/feedback", older, cookies["second"]).want(t, 201, "SLOW_REVIEW")
	sevenDay := send(t, app, "GET", "/api/v1/admin/analytics?period=7d", "", cookies["admin"])
	thirtyDay := send(t, app, "GET", "/api/v1/admin/analytics?period=30d", "", cookies["admin"])
	thirtyDay.want(t, 200, "SLOW_REVIEW")
	if strings.Contains(string(sevenDay.body), "SLOW_REVIEW") {
		t.Fatal("reason leaked across period cutoff")
	}
	var scoped struct{ Satisfaction feedbackDomain.Aggregate }
	if err := json.Unmarshal(thirtyDay.body, &scoped); err != nil || scoped.Satisfaction.Count != 2 ||
		scoped.Satisfaction.SatisfiedCount != 1 || scoped.Satisfaction.SatisfactionRate == nil ||
		*scoped.Satisfaction.SatisfactionRate != 50 {
		t.Fatalf("incorrect 30-day sample: %s, err=%v", thirtyDay.body, err)
	}
	myDepartment := send(t, app, "GET", "/api/v1/department/analytics", "", cookies["staff"])
	if strings.Contains(string(myDepartment.body), "SLOW_REVIEW") {
		t.Fatal("reason leaked across department scope")
	}

	// Exercise multi-reporter thread routing separately from the analytics fixture.
	secondTicket := makeTicket(4, now, depts[0])
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec("UPDATE users SET department_id=? WHERE id=?", depts[0], ids["second"]).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec("INSERT INTO user_roles(user_id,role) VALUES (?,'DEPARTMENT_STAFF')", ids["second"]).Error
	}); err != nil {
		t.Fatal(err)
	}
	for index, name := range []string{"reporter", "reporter", "second", "inactive"} {
		execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,lat,lng,
			submitted_at,reviewed_at,reviewed_by,ticket_id)
			VALUES (?,?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,?,?,?,?)`,
			fmt.Sprintf("RPT-2026-%05d", 10+index), ids[name], now, now, ids["reviewer"], secondTicket)
	}
	execute("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES (?,?)", secondTicket, ids["affected"])
	secondPath := "/api/v1/tickets/" + secondTicket
	newThread := secondPath + "/thread"
	send(t, app, "POST", newThread+"/request-info", `{}`, cookies["staff"]).want(t, 201, "SESSION_OPENED")
	wakes := threadNotifications.wakes
	send(t, app, "POST", newThread+"/messages", `{"body":"PRIVATE_REPORTER"}`, cookies["reporter"]).want(t, 201, "REPORTER")
	send(t, app, "POST", newThread+"/messages", `{"body":"PRIVATE_STAFF"}`, cookies["staff"]).want(t, 201, "DEPARTMENT_STAFF")
	send(t, app, "POST", newThread+"/request-info", "", cookies["second"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	send(t, app, "POST", newThread+"/messages", `{"body":"PRIVATE_FOLLOW_UP"}`, cookies["second"]).want(t, 201, `"authorRole":"REPORTER"`)
	if threadNotifications.wakes != wakes {
		t.Fatal("follow-ups woke the outbox")
	}
	var openingCount int64
	if err := db.DB(ctx).Table("email_notification_logs").Where("ticket_id=?", secondTicket).Count(&openingCount).Error; err != nil || openingCount != 2 {
		t.Fatalf("expected two notifications after follow-ups, got %d: %v", openingCount, err)
	}
	send(t, app, "POST", secondPath+"/resume", "", cookies["staff"]).want(t, 200, "IN_PROGRESS")
	send(t, app, "POST", newThread+"/request-info", "", cookies["staff"]).want(t, 201, "SESSION_OPENED")
	var markerTypes []string
	if err := db.DB(ctx).Table("thread_messages").Where("ticket_id=? AND message_type <> 'USER_MESSAGE'", secondTicket).
		Order("created_at,id").Pluck("message_type", &markerTypes).Error; err != nil ||
		!reflect.DeepEqual(markerTypes, []string{"SESSION_OPENED", "SESSION_CLOSED", "SESSION_OPENED"}) {
		t.Fatalf("unexpected session order: %v (%v)", markerTypes, err)
	}
	wait()
	var messages []struct{ RecipientUserID, Role, OpenedAt, Snapshot string }
	err = db.DB(ctx).Table("email_notification_logs").Select(`recipient_user_id, payload ->> 'role' AS role, payload ->> 'openedAt' AS opened_at, payload::text AS snapshot`).
		Where("ticket_id=? AND event_type='WAITING_INFORMATION'", secondTicket).Scan(&messages).Error
	if err != nil || len(messages) != 4 {
		t.Fatalf("expected four outbox snapshots, got %d: %v", len(messages), err)
	}
	counts := map[string]int{}
	for _, msg := range messages {
		counts[msg.Role]++
		if msg.OpenedAt == "" || strings.Contains(msg.Snapshot, "@ku.th") || strings.Contains(msg.Snapshot, "excerpt") ||
			(msg.RecipientUserID != ids["reporter"] && msg.RecipientUserID != ids["second"]) {
			t.Fatalf("unexpected recipient or author fields: %+v", msg)
		}
	}
	if counts["DEPARTMENT_STAFF"] != 4 || len(counts) != 1 {
		t.Fatalf("unexpected message counts: %v", counts)
	}
	var leaked int64
	err = db.DB(ctx).Table("audit_logs").Where("entity_id=? AND details::text LIKE '%PRIVATE_%'", secondTicket).Count(&leaked).Error
	if err != nil || leaked != 0 {
		t.Fatalf("thread content leaked to audit: %d %v", leaked, err)
	}
	execute("UPDATE users SET is_active=false WHERE id=?", ids["second"])
	execute("UPDATE thread_messages SET body='CHANGED_SOURCE' WHERE ticket_id=? AND message_type='USER_MESSAGE'", secondTicket)
	execute("UPDATE email_notification_logs SET last_attempt_at=now()-interval '2 minutes' WHERE ticket_id=?", secondTicket)
	for range 4 {
		didWork, err := outbox.DeliverNext(ctx, func(_ context.Context, msg notification.Delivery) error {
			plain, rich, err := templates.Render(msg.EventType, msg.Subject, msg.BodyPreview, msg.Payload)
			if err != nil || msg.RecipientEmail != "reporter@ku.th" || strings.Contains(plain, "CHANGED_SOURCE") ||
				strings.Contains(rich, "PRIVATE_") || !strings.Contains(rich, "#thread") {
				t.Fatalf("unexpected attempted delivery: %s", msg.ID)
			}
			return nil
		})
		if err != nil || !didWork {
			t.Fatalf("retry didWork=%v: %v", didWork, err)
		}
	}
	var withheld int64
	err = db.DB(ctx).Table("email_notification_logs").Where(`ticket_id=? AND recipient_user_id=?
		AND status='FAILED' AND retry_count=3 AND last_error='email recipient no longer eligible'`, secondTicket, ids["second"]).Count(&withheld).Error
	if err != nil || withheld != 2 {
		t.Fatalf("expected 2 terminal withheld deliveries, got %d: %v", withheld, err)
	}

	execute(`UPDATE email_notification_logs SET payload='{"ctaURL":false}', status='PENDING',
		sent_at=NULL, last_attempt_at=NULL WHERE id=(
			SELECT id FROM email_notification_logs WHERE ticket_id=? AND status='SENT' ORDER BY id LIMIT 1
		)`, secondTicket)
	notify.Wake()
	wait()
	err = db.DB(ctx).Table("email_notification_logs").Where("ticket_id=? AND last_error='email rendering failed'", secondTicket).Count(&withheld).Error
	if err != nil || withheld != 1 {
		t.Fatalf("expected one recorded rendering failure, got %d: %v", withheld, err)
	}
	send(t, app, "GET", newThread, "", cookies["reporter"]).want(t, 200, "CHANGED_SOURCE")
}

func TestBinaryFeedbackMigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	migrate := func(args ...string) {
		t.Helper()
		cmd := exec.CommandContext(ctx, "go", append([]string{"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations"}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("goose %v: %v %s", args, err, strings.ReplaceAll(string(out), dsn, "[database URL]"))
		}
	}
	execSQL := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	migrate("down-to", "20261201120200")
	user, ticket, submission := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec(`INSERT INTO users(id,auth_provider,provider_subject_id,username,real_name,email)
   VALUES (?,'GOOGLE','legacy','legacy','Legacy','legacy@ku.th')`, user).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec("INSERT INTO user_roles(user_id,role) VALUES (?,'REPORTER')", user).Error
	}); err != nil {
		t.Fatal(err)
	}

	execSQL(`INSERT INTO tickets(id,ticket_number,title,summary,status,resolved_at,severity,category_id,location_name,lat,lng,confirmed_by)
  VALUES (?,'TKT-2026-99999','Legacy','Legacy','RESOLVED',now(),'LOW',(SELECT id FROM categories LIMIT 1),'Gate',13.85,100.56,?)`,
		ticket, user)
	execSQL(`INSERT INTO feedback_submissions(id,ticket_id,reporter_id,speed_rating,quality_rating,communication_rating,overall_rating,comment)
  VALUES (?,?,?,3,4,2,5,'legacy comment')`, submission, ticket, user)
	migrate("up-to", "20261205084759")
	repo := feedbackDB.Repository{Repository: ticketDB.New(db), Connection: db}
	own, err := repo.Own(ctx, ticket, user)
	if err != nil || own == nil || own.ID != submission || own.Comment == nil || *own.Comment != "legacy comment" ||
		own.Ratings.Speed != feedbackDomain.Dissatisfied || own.Ratings.Quality != feedbackDomain.Satisfied ||
		own.Ratings.Communication != feedbackDomain.Dissatisfied || own.Ratings.Overall != feedbackDomain.Satisfied ||
		len(own.Reasons.Speed) != 1 || own.Reasons.Speed[0] != "OTHER" ||
		len(own.Reasons.Communication) != 1 || own.Reasons.Communication[0] != "OTHER" || len(own.Reasons.Quality) != 0 {
		t.Fatalf("legacy feedback was not converted correctly: %+v, err=%v", own, err)
	}
	if err := db.DB(ctx).Exec(`INSERT INTO feedback_dissatisfaction_reasons VALUES (?,'speed','NOT_FIXED')`, submission).Error; err == nil {
		t.Fatal("migration did not enforce dimension-specific reason codes")
	}
	migrate("down-to", "20261201120200")
	var scores struct{ SpeedRating, QualityRating, CommunicationRating, OverallRating int }
	if err := db.DB(ctx).Table("feedback_submissions").Where("id=?", submission).Take(&scores).Error; err != nil ||
		scores.SpeedRating != 1 || scores.QualityRating != 5 || scores.CommunicationRating != 1 || scores.OverallRating != 5 {
		t.Fatalf("wrong rollback scores: %+v, err=%v", scores, err)
	}
	if db.DB(ctx).Migrator().HasTable("feedback_dissatisfaction_reasons") {
		t.Fatal("reason table survived rollback")
	}
}
