package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notification "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	reviewDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func TestReviewerDetachRejectPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	now := time.Now().UTC()
	auth, _, master, audit := registerIdentity(app, db, config.Auth{
		AppBaseURL: "http://localhost:3000", BootstrapAdminEmails: []string{"admin@ku.th"},
	}, provider{accounts: map[string]identity.ExternalIdentity{
		"reviewer": account("reviewer@ku.th", "reviewer"), "owner": account("owner@ku.th", "owner"),
		"other": account("other@ku.th", "other"), "admin": account("admin@ku.th", "admin"),
	}}, time.Now)
	run := func(t *testing.T, query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	count := func(t *testing.T, want int, query string, args ...any) {
		t.Helper()
		var got int
		if err := db.DB(ctx).Raw(query, args...).Scan(&got).Error; err != nil || got != want {
			t.Fatalf("count = %d, want %d, error %v for %s", got, want, err, query)
		}
	}
	var category, department string
	for _, item := range []struct {
		table string
		id    *string
	}{{"categories", &category}, {"departments", &department}} {
		if err := db.DB(ctx).Table(item.table).Select("id").Where("is_active").Limit(1).Scan(item.id).Error; err != nil {
			t.Fatal(err)
		}
	}
	_, reviewer := login(t, app, "reviewer", "/")
	_, owner := login(t, app, "owner", "/")
	_, other := login(t, app, "other", "/")
	_, admin := login(t, app, "admin", "/")
	reviewerID, _ := me(t, app, reviewer)
	ownerID, _ := me(t, app, owner)
	otherID, _ := me(t, app, other)
	run(t, "WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", reviewerID)

	var objects media.ObjectStore = storage.NewMemory()
	if endpoint := os.Getenv("KU_SPOT_TEST_S3_ENDPOINT"); endpoint != "" {
		s3, err := storage.NewS3(config.Storage{
			Endpoint: endpoint, Region: "us-east-1", Bucket: "ku-spot-detach-reject-test",
			AccessKeyID:     os.Getenv("KU_SPOT_TEST_S3_ACCESS_KEY_ID"),
			SecretAccessKey: os.Getenv("KU_SPOT_TEST_S3_SECRET_ACCESS_KEY"),
			UsePathStyle:    true, AutoCreateBucket: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := s3.Initialize(ctx); err != nil {
			t.Fatal(err)
		}
		objects = s3
	}
	put := func(t *testing.T, prefix string) string {
		t.Helper()
		key := prefix + "/" + uuid.NewString() + ".png"
		if err := objects.Put(ctx, key, "image/png", []byte("proof")); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			if err := objects.Delete(cleanup, key); err != nil && !errors.Is(err, storage.ErrObjectNotFound) {
				t.Error(err)
			}
		})
		return key
	}
	outbox := &reassignmentOutbox{repo: notificationDB.Repository{DB: db}}
	synthesis := make(chan review.ReevaluationInput, 1)
	release := make(chan struct{})
	releaseSynthesis := sync.OnceFunc(func() { close(release) })
	t.Cleanup(releaseSynthesis)
	analyzer := stubReevalAnalyzer{
		summarize: func(ctx context.Context, input review.ReevaluationInput) (review.ReevaluationOutput, error) {
			synthesis <- input
			select {
			case <-release:
				return review.ReevaluationOutput{}, errors.New("test shutdown")
			case <-ctx.Done():
				return review.ReevaluationOutput{}, ctx.Err()
			}
		},
		embed: func(_ context.Context, _ tickets.TicketEmbeddingInput, _, _ float64) (report.Embedding, error) {
			return report.Embedding{Model: "mock", TextVersion: "v1", Dimensions: 2, Values: []float64{1, 0}}, nil
		},
	}
	_, _, service, err := registerReports(app, db, auth, objects, master, audit, nil, analyzer, nil, time.Now, outbox)
	if err != nil {
		t.Fatal(err)
	}
	registerTicketOperations(app, db, auth, objects, audit, nil, time.Now)
	threadStore := threadsDB.Repository{Repository: ticketDB.New(db), Connection: db}
	threadsHTTP.Register(app.Group("/api/v1"), threads.Service{Store: threadStore, Audit: audit, Now: time.Now}, auth)
	address := reviewLiveListener(t, app, auth, service, db)

	wait := func(t *testing.T) {
		t.Helper()
		limit, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if err := service.Wait(limit); err != nil {
			t.Fatal(err)
		}
	}

	goose := func(wantError string, args ...string) {
		t.Helper()
		limit, cancel := context.WithTimeout(ctx, 3*time.Minute)
		defer cancel()
		command := exec.CommandContext(limit, "go", append([]string{
			"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations",
		}, args...)...)
		command.Dir = "../.."
		command.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		output, err := command.CombinedOutput()
		safe := strings.ReplaceAll(string(output), dsn, "[database URL]")
		if (wantError == "" && err != nil) || (wantError != "" && (err == nil || !strings.Contains(safe, wantError))) {
			t.Fatalf("Goose %v: %v\n%s", args, err, safe)
		}
	}
	goose("", "down-to", "20261203145304")
	goose("", "up")

	seedReport := func(t *testing.T, number, ticketID, ownerID string) string {
		t.Helper()
		id := uuid.NewString()
		run(t, `
			INSERT INTO reports (id, report_number, reporter_id, status, title, description, location_name,
			                     lat, lng, submitted_at, ticket_id)
			VALUES (?, ?, ?, 'CONFIRMED', 'Lamp', 'Broken lamp near entrance', 'Gate', 13.85, 100.56, ?, ?)
		`, id, number, ownerID, now, ticketID)
		return id
	}
	detach := func(t *testing.T, ticketID, reportID, reason string, confirm bool, users ...*http.Cookie) response {
		t.Helper()
		path := "/api/v1/reviewer/tickets/" + ticketID + "/reports/" + reportID + "/detach-reject"
		return send(t, app, "POST", path, fmt.Sprintf(`{"reason":%q,"confirmVoidTicket":%t}`, reason, confirm), users...)
	}
	assertRejected := func(t *testing.T, ticketID, reportID, action string) {
		t.Helper()
		count(t, 1, `SELECT count(*) FROM reports WHERE id=? AND status='REJECTED' AND ticket_id IS NULL
		            AND rejection_reason='Private reason' AND reviewed_by=? AND reviewed_at IS NOT NULL`, reportID, reviewerID)
		count(t, 2, `SELECT count(*) FROM audit_logs WHERE action=? AND details->>'reason'='Private reason'
		            AND ((entity_type='TICKET' AND entity_id=?) OR (entity_type='REPORT' AND entity_id=?))`,
			action, ticketID, reportID)
		count(t, 1, `SELECT count(*) FROM email_notification_logs WHERE report_id=? AND ticket_id IS NULL
		            AND recipient_user_id=? AND event_type='REPORT_REJECTED' AND payload->>'reason'='Private reason'`,
			reportID, ownerID)
	}

	t.Run("detach surviving Ticket", func(t *testing.T) {
		ticketID := seedMetadataTicket(ctx, t, db, "TKT-2026-90001", "WAITING_INFORMATION", category, reviewerID, now)
		const reportNumber = "RPT-2026-90001"
		reportID := seedReport(t, reportNumber, ticketID, ownerID)
		remaining := seedReport(t, "RPT-2026-90002", ticketID, otherID)
		ownTicket := seedMetadataTicket(ctx, t, db, "TKT-2026-90008", "CONFIRMED", category, reviewerID, now)
		ownReport := seedReport(t, "RPT-2026-90008", ownTicket, reviewerID)
		finalTicket := seedMetadataTicket(ctx, t, db, "TKT-2026-90009", "RESOLVED", category, reviewerID, now)
		finalReport := seedReport(t, "RPT-2026-90009", finalTicket, ownerID)
		pendingEmail := func(event notification.EventType, reportID, recipientID, email string) string {
			t.Helper()
			id := uuid.NewString()
			run(t, `INSERT INTO email_notification_logs
			        (id,event_type,ticket_id,report_id,recipient_user_id,recipient_email,subject,body_preview,created_at)
			        VALUES (?,?,?,?,?,?,'Confirmation','Link',?)`, id, event, ticketID, reportID, recipientID, email, now.Add(-time.Hour))
			return id
		}
		pending := make([]string, 0, 3)
		for _, event := range []notification.EventType{
			notification.ConfirmedNew, notification.ConfirmedExisting, notification.EventReportReassigned,
		} {
			pending = append(pending, pendingEmail(event, reportID, ownerID, "owner@ku.th"))
		}
		assertIneligible := func(id string) {
			t.Helper()
			count(t, 1, `SELECT count(*) FROM email_notification_logs
			            WHERE id=? AND status='FAILED' AND retry_count >= 3 AND last_error=? AND sent_at IS NULL`,
				id, notification.IneligibleRecipient)
		}
		imageID := uuid.NewString()
		run(t, `INSERT INTO report_images (id, report_id, uploaded_by, storage_key, file_name, mime_type, size_bytes)
		        VALUES (?, ?, ?, ?, 'proof.png', 'image/png', 5)`, imageID, reportID, ownerID, put(t, "reports"))
		run(t, "INSERT INTO ticket_ai_reevaluations (ticket_id, triggered_by_report_id, ticket_revision) VALUES (?, ?, 2)", ticketID, reportID)
		imagePath := "/api/v1/media/report-images/" + imageID
		threadPath := "/api/v1/tickets/" + ticketID + "/thread"
		publicReport := "/api/v1/campus/reports/" + reportNumber
		send(t, app, "GET", threadPath, "", owner).want(t, 200, "")
		send(t, app, "GET", publicReport, "", other).want(t, 200, reportNumber)
		image := send(t, app, "GET", imagePath, "", other)
		image.want(t, 200, "proof")
		if image.Header.Get("Cache-Control") != "private, no-store" {
			t.Fatal("public image must be fetched with fresh authorization")
		}
		detach(t, ticketID, reportID, "reason", false).want(t, 401, "UNAUTHENTICATED")
		detach(t, ticketID, reportID, "reason", false, owner).want(t, 403, "FORBIDDEN")
		setReviewerTestCampus(ctx, t, db, reviewerID, "SRC")
		detach(t, ticketID, reportID, "reason", false, reviewer).want(t, 403, "FORBIDDEN")
		setReviewerTestCampus(ctx, t, db, reviewerID, "BKN")

		detach(t, "invalid", reportID, "reason", false, reviewer).want(t, 400, "INVALID_REQUEST")
		detach(t, ticketID, "invalid", "reason", false, reviewer).want(t, 400, "INVALID_REQUEST")
		detach(t, uuid.NewString(), reportID, "", false, reviewer).want(t, 404, "NOT_FOUND")
		detach(t, ticketID, reportID, "  ", false, reviewer).want(t, 422, "REJECTION_REASON_REQUIRED")
		detach(t, ticketID, reportID, strings.Repeat("ก", 1001), false, reviewer).want(t, 422, "VALIDATION_ERROR")
		detach(t, ticketID, reportID, "reason", false, admin).want(t, 403, "ADMIN_NON_OPERATIONAL")
		detach(t, ownTicket, ownReport, "  ", false, reviewer).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
		detach(t, finalTicket, finalReport, "reason", true, reviewer).want(t, 409, "TICKET_IS_FINAL")
		seedReport(t, "RPT-2026-90007", finalTicket, reviewerID)
		detach(t, finalTicket, finalReport, "reason", true, reviewer).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
		detach(t, ticketID, finalReport, "reason", false, reviewer).want(t, 404, "NOT_FOUND")
		outbox.fail.Store(true)
		detach(t, ticketID, reportID, "Private reason", false, reviewer).want(t, 500, "")
		outbox.fail.Store(false)
		count(t, 2, "SELECT count(*) FROM reports WHERE ticket_id=? AND status='CONFIRMED'", ticketID)
		count(t, 0, "SELECT count(*) FROM public_activity_events WHERE ticket_id=?", ticketID)
		for _, id := range pending {
			count(t, 1, "SELECT count(*) FROM email_notification_logs WHERE id=? AND status='PENDING'", id)
		}
		stream := reviewLiveStream(ctx, t, address, ticketID, owner)
		detach(t, ticketID, reportID, "  Private reason  ", false, reviewer).want(t, 200, `"ticketVoided":false`)
		wantLiveTerminal(t, stream, "event: access.revoked")
		for _, id := range pending {
			assertIneligible(id)
		}
		// Model a stale confirmation that reaches the worker after membership changed.
		staleID := pendingEmail(notification.ConfirmedExisting, reportID, ownerID, "owner@ku.th")
		found, err := outbox.repo.DeliverNext(ctx, func(context.Context, notification.Delivery) error {
			t.Error("stale confirmation must not reach the sender")
			return nil
		})
		if err != nil || !found {
			t.Fatalf("processing stale confirmation: found=%t, err=%v", found, err)
		}
		assertIneligible(staleID)

		// A terminal invalidation during SMTP I/O must survive a successful send callback.
		inFlightID := pendingEmail(notification.ConfirmedNew, remaining, otherID, "other@ku.th")
		var sent bool
		found, err = outbox.repo.DeliverNext(ctx, func(_ context.Context, delivery notification.Delivery) error {
			if delivery.ID != inFlightID {
				t.Errorf("claimed %q, want %q", delivery.ID, inFlightID)
			}
			sent = true
			return db.DB(ctx).Exec(`UPDATE email_notification_logs
				SET status='FAILED', retry_count=3, last_error=? WHERE id=?`,
				notification.IneligibleRecipient, inFlightID).Error
		})
		if err != nil || !found || !sent {
			t.Fatalf("processing in-flight confirmation: found=%t, sent=%t, err=%v", found, sent, err)
		}
		assertIneligible(inFlightID)

		detach(t, ticketID, remaining, "reason", false, reviewer).want(t, 409, "CONFIRM_VOID_REQUIRED")
		assertRejected(t, ticketID, reportID, "DETACH_AND_REJECT_REPORT")
		send(t, app, "GET", publicReport, "", other).want(t, 404, "")
		send(t, app, "GET", imagePath, "", other).want(t, 404, "")
		send(t, app, "GET", imagePath, "").want(t, 401, "UNAUTHENTICATED")
		send(t, app, "GET", imagePath, "", owner).want(t, 200, "proof")
		send(t, app, "GET", imagePath, "", reviewer).want(t, 200, "proof")
		send(t, app, "GET", threadPath, "", owner).want(t, 403, "THREAD_ACCESS_DENIED")
		send(t, app, "GET", threadPath, "", other).want(t, 200, "")
		public := send(t, app, "GET", "/api/v1/campus/tickets/TKT-2026-90001", "", other)
		public.want(t, 200, "REPORT_DETACHED")
		if strings.Contains(string(public.body), "Private reason") || strings.Contains(string(public.body), reportNumber) {
			t.Fatalf("public Ticket leaked rejected Report data: %s", public.body)
		}
		select {
		case input := <-synthesis:
			if len(input.Reports) != 1 {
				t.Fatalf("AI re-evaluation received %d Reports, want only remaining Report", len(input.Reports))
			}
		case <-time.After(5 * time.Second):
			t.Fatal("AI re-evaluation did not start")
		}
		count(t, 1, `SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id=? AND triggered_by_report_id=?
		            AND ticket_revision=3 AND status='PENDING' AND NOT is_outdated`, ticketID, reportID)
		count(t, 1, "SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id=? AND ticket_revision=2 AND is_outdated", ticketID)
		releaseSynthesis()
		wait(t)
		count(t, 1, "SELECT count(*) FROM ticket_embeddings WHERE ticket_id=?", ticketID)
	})

	for i, status := range []string{"CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION"} {
		t.Run("void "+status, func(t *testing.T) {
			number := fmt.Sprintf("TKT-2026-%05d", 90010+i)
			ticketID := seedMetadataTicket(ctx, t, db, number, status, category, reviewerID, now)
			reportID := seedReport(t, fmt.Sprintf("RPT-2026-%05d", 90010+i), ticketID, ownerID)
			run(t, "INSERT INTO ticket_department_assignments (ticket_id, department_id, assigned_by) VALUES (?, ?, ?)", ticketID, department, reviewerID)
			run(t, "INSERT INTO ticket_affected_users (ticket_id, user_id) VALUES (?, ?)", ticketID, otherID)
			run(t, "INSERT INTO ticket_ai_reevaluations (ticket_id, triggered_by_report_id, ticket_revision) VALUES (?, ?, 2)", ticketID, reportID)
			hintID := uuid.NewString()
			run(t, `INSERT INTO reports (id, reporter_id, status, requested_target_ticket_id)
			        VALUES (?, ?, 'DRAFT', ?)`, hintID, otherID, ticketID)
			activityID, threadID := uuid.NewString(), uuid.NewString()
			run(t, `INSERT INTO public_activity_events (id, ticket_id, type, actor_id, actor_role, summary)
			        VALUES (?, ?, 'TICKET_CONFIRMED', ?, 'REVIEWER', 'Confirmed')`, activityID, ticketID, reviewerID)
			run(t, `INSERT INTO thread_messages (id, ticket_id, author_id, author_role, body)
			        VALUES (?, ?, ?, 'REPORTER', 'Private thread')`, threadID, ticketID, ownerID)
			evidence, private := put(t, "activity"), put(t, "threads")
			run(t, `INSERT INTO activity_evidence_images (activity_event_id, uploaded_by, storage_key, file_name, mime_type, size_bytes)
			        VALUES (?, ?, ?, 'proof.png', 'image/png', 5)`, activityID, reviewerID, evidence)
			run(t, `INSERT INTO thread_message_images (ticket_id, thread_message_id, uploaded_by, storage_key, file_name, mime_type, size_bytes)
			        VALUES (?, ?, ?, ?, 'proof.png', 'image/png', 5)`, ticketID, threadID, ownerID, private)
			sentID, pendingID := uuid.NewString(), uuid.NewString()
			run(t, `INSERT INTO email_notification_logs
			        (id,event_type,ticket_id,report_id,recipient_user_id,recipient_email,subject,body_preview,status,sent_at,last_attempt_at,payload)
			        VALUES (?, 'CONFIRMED_NEW_TICKET', ?, ?, ?, 'owner@ku.th', 'Sent', 'Link', 'SENT', ?, ?, '{"snapshot":true}'),
			               (?, 'REPORT_REASSIGNED', ?, ?, ?, 'owner@ku.th', 'Pending', 'Link', 'PENDING', NULL, ?, '{}')`,
				sentID, ticketID, reportID, ownerID, now, now, pendingID, ticketID, reportID, ownerID, now.Add(-time.Hour))

			detach(t, ticketID, reportID, "Private reason", false, reviewer).want(t, 409, "CONFIRM_VOID_REQUIRED")
			count(t, 1, "SELECT count(*) FROM tickets WHERE id=?", ticketID)
			if status == "WAITING_INFORMATION" {
				stream := openLive(ctx, t, address+"/api/v1/tickets/"+ticketID+"/thread/events", owner, threadID)
				detach(t, ticketID, reportID, "Private reason", true, reviewer).want(t, 200, `"ticketVoided":true`)
				wantLiveTerminal(t, stream, `"ticketStatus":"VOIDED"`)
			} else {
				detach(t, ticketID, reportID, "Private reason", true, reviewer).want(t, 200, `"ticketVoided":true`)
			}
			for _, key := range []string{evidence, private} {
				if _, err := objects.Get(ctx, key); !errors.Is(err, storage.ErrObjectNotFound) {
					t.Fatalf("cascaded object exists or read failed: %s: %v", key, err)
				}
			}
			wait(t)
			assertRejected(t, ticketID, reportID, "VOID_TICKET_AND_REJECT_REPORT")
			send(t, app, "GET", "/api/v1/campus/tickets/"+number, "", other).want(t, 404, "")
			count(t, 0, "SELECT count(*) FROM tickets WHERE id=?", ticketID)
			for _, table := range []string{"ticket_department_assignments", "ticket_affected_users", "ticket_ai_reevaluations",
				"public_activity_events", "thread_messages", "thread_message_images"} {
				count(t, 0, "SELECT count(*) FROM "+table+" WHERE ticket_id=?", ticketID)
			}
			count(t, 0, "SELECT count(*) FROM activity_evidence_images WHERE activity_event_id=?", activityID)
			count(t, 1, "SELECT count(*) FROM reports WHERE id=? AND requested_target_ticket_id IS NULL", hintID)
			count(t, 1, `SELECT count(*) FROM email_notification_logs WHERE id=? AND ticket_id IS NULL
			            AND status='SENT' AND payload='{"snapshot":true}'::jsonb`, sentID)
			count(t, 1, `SELECT count(*) FROM email_notification_logs WHERE id=? AND ticket_id IS NULL
			            AND status='FAILED' AND retry_count >= 3 AND last_error='ticket voided'`, pendingID)
		})
	}

	t.Run("concurrent detaches cannot remove the last Report", func(t *testing.T) {
		ticketID := seedMetadataTicket(ctx, t, db, "TKT-2026-90020", "CONFIRMED", category, reviewerID, now)
		a := seedReport(t, "RPT-2026-90020", ticketID, ownerID)
		b := seedReport(t, "RPT-2026-90021", ticketID, otherID)
		campusID := "b5500000-0000-4000-8000-000000000001"
		actor := identity.User{ID: reviewerID, IsActive: true, Roles: []identity.Role{identity.Reviewer}, ReviewerCampusID: &campusID}
		start := make(chan struct{})
		results := make(chan error, 2)
		for _, id := range []string{a, b} {
			go func() {
				<-start
				_, err := service.DetachAndReject(ctx, actor, ticketID, id, review.DetachRejectInput{Reason: "test"})
				results <- err
			}()
		}
		close(start)
		var successes, conflicts int
		for range 2 {
			err := <-results
			switch {
			case err == nil:
				successes++
			case errors.Is(err, reviewDomain.ErrConfirmVoidRequired):
				conflicts++
			default:
				t.Fatalf("unexpected outcome: %v", err)
			}
		}
		if successes != 1 || conflicts != 1 {
			t.Fatalf("got %d successes and %d conflicts", successes, conflicts)
		}
		wait(t)
		count(t, 1, "SELECT count(*) FROM reports WHERE ticket_id=? AND status='CONFIRMED'", ticketID)
	})

	var delivered int
	for range 6 {
		found, err := outbox.repo.DeliverNext(ctx, func(_ context.Context, row notification.Delivery) error {
			if row.EventType != notification.ReportRejected {
				t.Errorf("unexpected delivery after void: %s", row.EventType)
			}
			delivered++
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		if !found {
			break
		}
	}
	if delivered != 5 {
		t.Fatalf("delivered %d rejection emails, want 5", delivered)
	}
	goose("Cannot downgrade while voided Ticket notification history exists", "down-to", "20261203145304")
}
