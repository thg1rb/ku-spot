package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	feedbackHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/inbound/http"
	feedbackDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/outbound/postgres"
	feedback "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/application"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	notification "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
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
	}{
		{[]string{"down-to", "20261129110647"}, false},
		{[]string{"up"}, true},
	} {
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

func TestPhase7HTTPPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	origin := "http://localhost:3000"
	users := map[string]identity.ExternalIdentity{}
	for _, name := range []string{"reviewer", "reporter", "staff", "outsider", "admin", "inactive", "affected"} {
		users[name] = account(name+"@ku.th", name)
	}
	now := time.Now().UTC().Truncate(time.Second)
	clock := func() time.Time { return now }
	auth, _, _, audit := registerIdentity(app, db, config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}, provider{accounts: users}, clock)
	outbox := notificationDB.Repository{DB: db}
	notify := notifications.New(outbox, failingEmail{}, origin)
	tickets, _ := registerTicketOperations(app, db, auth, storage.NewMemory(), audit, emailHooks{notify}, clock)
	repo := ticketDB.New(db)
	feedbackService := feedback.Service{Store: feedbackDB.Repository{Repository: repo, Connection: db}, Audit: audit}
	tickets.SetFeedbackReader(feedbackService)
	api := app.Group("/api/v1")
	threadsHTTP.Register(api, threads.Service{Store: threadsDB.Repository{Repository: repo, Connection: db}, Audit: audit, Notifications: notify, Now: clock}, auth)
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
	for _, name := range []string{"reporter", "reviewer"} {
		execute("INSERT INTO user_roles(user_id,role) VALUES (?,'REVIEWER')", ids[name])
	}
	execute("UPDATE users SET is_active=false WHERE id=?", ids["inactive"])
	makeTicket := func(n int, confirmed time.Time, dept string) string {
		id := uuid.NewString()
		execute(`INSERT INTO tickets(id,ticket_number,title,summary,status,severity,category_id,location_name,lat,lng,confirmed_by,confirmed_at)
  VALUES (?,?,'Lighting','Gate','CONFIRMED','HIGH',?,'Gate',13.85,100.56,?,?)`, id, fmt.Sprintf("TKT-2026-%05d", n), category, ids["reviewer"], confirmed)
		execute("INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by) VALUES (?,?,?)", id, dept, ids["reviewer"])
		return id
	}
	id := makeTicket(1, now.Add(-2*time.Hour), depts[0])
	makeTicket(2, now.Add(-10*24*time.Hour), depts[1])
	makeTicket(3, now.Add(-45*24*time.Hour), depts[1])
	reportID := uuid.NewString()
	for index, report := range []string{reportID, uuid.NewString()} {
		execute(`INSERT INTO reports(id,report_number,reporter_id,status,title,description,location_name,lat,lng,submitted_at,reviewed_at,reviewed_by,ticket_id)
  VALUES (?,?,?,'CONFIRMED','Lamp','Broken lamp','Gate',13.85,100.56,?,?,?,?)`, report, fmt.Sprintf("RPT-2026-%05d", index+1), ids["reporter"],
			now.Add(-3*time.Hour), now.Add(-2*time.Hour), ids["reviewer"], id)
	}
	execute("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES (?,?)", id, ids["affected"])
	path := "/api/v1/tickets/" + id
	public := "/api/v1/public/tickets/TKT-2026-00001"
	thread := path + "/thread"
	body := `{"body":"PRIVATE_QUESTION"}`
	send(t, app, "GET", thread, "").want(t, 401, "UNAUTHENTICATED")
	for _, name := range []string{"admin", "outsider", "affected", "inactive"} {
		send(t, app, "GET", thread, "", cookies[name]).want(t, 403, "THREAD_ACCESS_DENIED")
	}
	execute("UPDATE sessions SET revoked_at=now() WHERE user_id=?", ids["inactive"])
	send(t, app, "GET", thread, "", cookies["inactive"]).want(t, 401, "UNAUTHENTICATED")
	for _, name := range []string{"staff", "reporter", "reviewer"} {
		send(t, app, "GET", thread, "", cookies[name]).want(t, 200, `"canView":false`)
		send(t, app, "POST", thread+"/messages", body, cookies[name]).want(t, 409, "THREAD_READ_ONLY")
	}
	send(t, app, "POST", thread+"/request-info", body, cookies["reporter"]).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	execute("ALTER TABLE email_notification_logs RENAME TO temporarily_unavailable_outbox")
	send(t, app, "POST", thread+"/request-info", body, cookies["staff"]).want(t, 500, "INTERNAL_ERROR")
	execute("ALTER TABLE temporarily_unavailable_outbox RENAME TO email_notification_logs")
	send(t, app, "GET", thread, "", cookies["staff"]).want(t, 200, `"ticketStatus":"CONFIRMED"`)
	send(t, app, "POST", thread+"/request-info", body, cookies["staff"]).want(t, 201, `"authorRole":"DEPARTMENT_STAFF"`)
	send(t, app, "POST", thread+"/request-info", body, cookies["reviewer"]).want(t, 409, "TRANSITION_FORBIDDEN")
	send(t, app, "POST", thread+"/messages", `{"body":"PRIVATE_REPLY"}`, cookies["reporter"]).want(t, 201, `"authorRole":"REPORTER"`)
	send(t, app, "GET", thread, "", cookies["reviewer"]).want(t, 200, "PRIVATE_REPLY")
	send(t, app, "POST", path+"/resume", "", cookies["staff"]).want(t, 200, "IN_PROGRESS")
	send(t, app, "GET", thread, "", cookies["reporter"]).want(t, 200, `"canPost":false`)
	send(t, app, "POST", thread+"/messages", body, cookies["staff"]).want(t, 409, "THREAD_READ_ONLY")
	detail := send(t, app, "GET", public, "")
	detail.want(t, 200, "ขอข้อมูลเพิ่มเติมจากผู้แจ้งปัญหา")
	if strings.Count(string(detail.body), "ขอข้อมูลเพิ่มเติมจากผู้แจ้งปัญหา") != 1 {
		t.Fatal("expected one public request activity")
	}
	if strings.Contains(string(detail.body), "PRIVATE_") {
		t.Fatal("private thread leaked")
	}
	ratings := `{"ratings":{"speed":1,"quality":3,"communication":5,"overall":3},"comment":"PRIVATE_FEEDBACK"}`
	send(t, app, "PUT", path+"/feedback", ratings, cookies["reporter"]).want(t, 409, "TRANSITION_FORBIDDEN")
	send(t, app, "POST", path+"/departments/complete", `{}`, cookies["staff"]).want(t, 200, "RESOLVED")
	send(t, app, "GET", thread, "", cookies["reporter"]).want(t, 200, `"messages":[]`)
	send(t, app, "POST", thread+"/request-info", body, cookies["staff"]).want(t, 409, "TRANSITION_FORBIDDEN")
	send(t, app, "POST", thread+"/messages", body, cookies["reporter"]).want(t, 409, "THREAD_READ_ONLY")
	send(t, app, "PUT", path+"/feedback", ratings, cookies["affected"]).want(t, 403, "FORBIDDEN")
	send(t, app, "PUT", path+"/feedback", ratings, cookies["admin"]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "PUT", path+"/feedback", strings.Replace(ratings, `"speed":1`, `"speed":6`, 1), cookies["reporter"]).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "PUT", path+"/feedback", ratings, cookies["reporter"]).want(t, 200, `"average":3`)
	send(t, app, "PUT", path+"/feedback", `{"ratings":{"speed":5,"quality":3,"communication":5,"overall":3},"comment":"   \t\n  "}`, cookies["reporter"]).want(t, 200, `"comment":null`)
	send(t, app, "PUT", path+"/feedback", strings.Replace(ratings, `"speed":1`, `"speed":5`, 1), cookies["reporter"]).want(t, 200, `"average":4`)
	detail = send(t, app, "GET", public, "")
	detail.want(t, 200, `"viewerFeedback":null`)
	if strings.Contains(string(detail.body), "PRIVATE_FEEDBACK") || strings.Contains(string(detail.body), ids["reporter"]) {
		t.Fatal("individual feedback leaked")
	}
	send(t, app, "GET", public, "", cookies["reporter"]).want(t, 200, "PRIVATE_FEEDBACK")
	send(t, app, "GET", public, "", cookies["staff"]).want(t, 200, `"viewerFeedback":null`)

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
		EventType, RecipientUserID, Subject, Status string
		RetryCount                                  int
		LastError                                   *string
	}
	loadRows := func() {
		t.Helper()
		if err := db.DB(ctx).Table("email_notification_logs").Order("event_type").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		if len(rows) != 4 {
			t.Fatalf("expected one row per event, got %d", len(rows))
		}
		for _, r := range rows {
			if r.RecipientUserID != ids["reporter"] || !strings.HasPrefix(r.Subject, "[KU Spot] ") || r.Status != "FAILED" || r.LastError == nil {
				t.Fatalf("bad outbox row: %+v", r)
			}
		}
	}
	loadRows()
	for range 3 {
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
	delivered, err := outbox.DeliverNext(ctx, func(sendCtx context.Context, msg email.Message) error {
		var lockedID string
		if lockErr := db.WithTx(sendCtx, func(tx context.Context) error {
			return db.DB(tx).Raw("SELECT id FROM email_notification_logs WHERE id=? FOR UPDATE NOWAIT", msg.ID).Scan(&lockedID).Error
		}); lockErr != nil || lockedID != msg.ID {
			t.Fatalf("expected row lock to be released during SMTP I/O, got id=%q err=%v", lockedID, lockErr)
		}
		concurrentFound, concurrentErr := outbox.DeliverNext(sendCtx, func(context.Context, email.Message) error {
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
			Satisfaction struct {
				Count      int
				Average    float64
				Dimensions map[string]float64
			}
		}
		if err := json.Unmarshal(response.body, &result); err != nil {
			t.Fatal(err)
		}
		if result.Summary.TicketCount != expected || result.Summary.ReportCount != 2 || result.Summary.AffectedUserCount != 1 ||
			result.TimeMetrics.AvgReviewTimeMs != 3600000 || result.TimeMetrics.AvgResolutionTimeMs != 7200000 ||
			result.TimeMetrics.AvgTotalLeadTimeMs != 10800000 || (result.TimeMetrics.AvgAgingMs != nil) != (expected > 1) ||
			result.Satisfaction.Count != 1 || result.Satisfaction.Average != 4 || result.Satisfaction.Dimensions["speed"] != 5 {
			t.Fatalf("unexpected analytics %s", response.body)
		}
	}
}
