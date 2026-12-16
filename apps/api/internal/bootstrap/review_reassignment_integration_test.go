package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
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
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notification "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type splitTestAnalyzer struct {
	stubReevalAnalyzer
	preview func(review.SplitPreviewInput) (review.SplitPreview, error)
}

func (a splitTestAnalyzer) PreviewSplitTickets(_ context.Context, in review.SplitPreviewInput) (review.SplitPreview, error) {
	return a.preview(in)
}

type reassignmentOutbox struct {
	review.NoopHooks
	repo notificationDB.Repository
	fail atomic.Bool
}

func (o *reassignmentOutbox) Enqueue(ctx context.Context, event notification.Event) error {
	if o.fail.Load() {
		return errors.New("simulated outbox write error")
	}
	return o.repo.Enqueue(ctx, event, "https://ku.example")
}

func TestReviewerReassignmentPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	clock := time.Now
	const origin = "http://localhost:3000"
	auth, _, master, audit := registerIdentity(app, db, config.Auth{AppBaseURL: origin}, provider{
		accounts: map[string]identity.ExternalIdentity{
			"reviewer": account("reviewer@ku.th", "reviewer"),
			"owner":    account("owner@ku.th", "owner"),
			"other":    account("other@ku.th", "other"),
			"target":   account("target@ku.th", "target"),
		},
	}, clock)
	run := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	var cat, dept string
	if err := db.DB(ctx).Raw("SELECT id FROM categories WHERE is_active ORDER BY id LIMIT 1").Scan(&cat).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.DB(ctx).Raw("SELECT id FROM departments WHERE is_active ORDER BY id LIMIT 1").Scan(&dept).Error; err != nil {
		t.Fatal(err)
	}
	_, reviewer := login(t, app, "reviewer", "/")
	_, owner := login(t, app, "owner", "/")
	_, other := login(t, app, "other", "/")
	_, targetOwner := login(t, app, "target", "/")
	reviewerID, _ := me(t, app, reviewer)
	ownerID, _ := me(t, app, owner)
	otherID, _ := me(t, app, other)
	targetOwnerID, _ := me(t, app, targetOwner)
	for _, id := range []string{reviewerID, ownerID, otherID, targetOwnerID} {
		run("WITH inserted AS (INSERT INTO user_roles (user_id, role) VALUES (?, 'REVIEWER') RETURNING user_id, role) UPDATE users SET reviewer_campus_id = (SELECT id FROM campuses WHERE code = 'BKN') WHERE id IN (SELECT user_id FROM inserted WHERE role = 'REVIEWER')", id)
	}
	now := clock()
	source := seedMetadataTicket(ctx, t, db, "TKT-2026-90001", "WAITING_INFORMATION", cat, reviewerID, now)
	target := seedMetadataTicket(ctx, t, db, "TKT-2026-90002", "WAITING_INFORMATION", cat, reviewerID, now)
	final := seedMetadataTicket(ctx, t, db, "TKT-2026-90003", "RESOLVED", cat, reviewerID, now)

	seedReport := func(number int, ticketID, reporterID, place string) string {
		t.Helper()
		id := uuid.NewString()
		run(`
			INSERT INTO reports (id, report_number, reporter_id, status, title, description, location_name, location_detail_note,
			                     lat, lng, submitted_at, ticket_id)
			VALUES (?, ?, ?, 'CONFIRMED', 'Lamp', 'Broken lamp', ?, 'Near entrance', 13.85, 100.56, ?, ?)
		`, id, fmt.Sprintf("RPT-2026-%05d", number), reporterID, place, now, ticketID)
		return id
	}
	moved := seedReport(1, source, ownerID, "Gate 1")
	splitA := seedReport(2, source, otherID, "Gate 2")
	splitB := seedReport(3, source, otherID, "Gate 3")
	remaining := seedReport(4, source, otherID, "Gate 4")
	targetReport := seedReport(5, target, targetOwnerID, "Gate 5")
	finalReport := seedReport(6, final, otherID, "Gate 6")
	run("INSERT INTO ticket_ai_reevaluations (ticket_id, triggered_by_report_id, ticket_revision) VALUES (?, ?, 2), (?, ?, 2)", source, moved, target, targetReport)
	outbox := &reassignmentOutbox{repo: notificationDB.Repository{DB: db}}
	var previewCalls atomic.Int32
	var previewOutage atomic.Bool
	previewInputs := make(chan review.SplitPreviewInput, 4)
	releaseFirstSynthesis := make(chan struct{})
	release := sync.OnceFunc(func() { close(releaseFirstSynthesis) })
	t.Cleanup(release)
	analyzer := splitTestAnalyzer{
		stubReevalAnalyzer: stubReevalAnalyzer{
			summarize: func(ctx context.Context, in review.ReevaluationInput) (review.ReevaluationOutput, error) {
				select {
				case <-releaseFirstSynthesis:
				case <-ctx.Done():
					return review.ReevaluationOutput{}, ctx.Err()
				}
				return review.ReevaluationOutput{
					SuggestedTitle: "Advisory", SuggestedSummary: in.Reports[0].Description, SuggestedSeverity: "LOW",
				}, nil
			},
			embed: func(_ context.Context, _ tickets.TicketEmbeddingInput, _, _ float64) (report.Embedding, error) {
				return report.Embedding{Model: "mock", TextVersion: "v1", Dimensions: 2, Values: []float64{1, 0}}, nil
			},
		},
		preview: func(input review.SplitPreviewInput) (review.SplitPreview, error) {
			previewCalls.Add(1)
			previewInputs <- input
			if previewOutage.Load() {
				return review.SplitPreview{}, errors.New("simulated gateway outage")
			}
			bogus := uuid.NewString()
			confidence := 0.81
			return review.SplitPreview{
				MergeTicketsPreview: review.MergeTicketsPreview{
					SuggestedTitle: "Advisory", SuggestedSummary: "Summary", SuggestedSeverity: "LOW",
					SuggestedCategoryID: &bogus, RecommendedDepartmentIDs: []string{dept, bogus, dept},
				},
				SeverityConfidence: &confidence,
			}, nil
		},
	}
	objects := storage.NewMemory()
	_, _, service, err := registerReports(app, db, auth, objects, master, audit, nil, analyzer, nil, clock, outbox)
	if err != nil {
		t.Fatal(err)
	}
	registerTicketOperations(app, db, auth, objects, audit, nil, clock)
	threadStore := threadsDB.Repository{Repository: ticketDB.New(db), Connection: db}
	threadsHTTP.Register(app.Group("/api/v1"), threads.Service{Store: threadStore, Audit: audit, Now: clock}, auth)

	address := reviewLiveListener(t, app, auth, service, db)

	move := func(from, reportID, to string, user *http.Cookie) response {
		return send(t, app, "POST", "/api/v1/reviewer/tickets/"+from+"/reports/"+reportID+"/move",
			fmt.Sprintf(`{"targetTicketId":%q}`, to), user)
	}
	thread := func(ticketID string, user *http.Cookie) response {
		return send(t, app, "GET", "/api/v1/tickets/"+ticketID+"/thread", "", user)
	}

	t.Run("move candidates use report version and eligible active summaries", func(t *testing.T) {
		path := "/api/v1/reviewer/tickets/" + source + "/reports/" + moved + "/move-candidates"
		get := func(user *http.Cookie) response { //nolint:contextcheck // In-process HTTP requests use the server request context.
			return send(t, app, http.MethodGet, path, "", user)
		}
		get(reviewer).want(t, 200, `"aiStatus":"UNAVAILABLE","candidates":[]`)
		get(owner).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")

		owned := seedMetadataTicket(ctx, t, db, "TKT-2026-99990", "CONFIRMED", cat, reviewerID, now)
		seedReport(99990, owned, reviewerID, "Gate 1")
		run("UPDATE tickets SET title = 'Lamp' WHERE id IN ?", []string{source, target, final, owned})
		run("UPDATE reports SET version = 2 WHERE id = ?", moved)
		run(`INSERT INTO ai_analysis_runs
			(report_id, report_version, status, keywords, embedding_model, embedding_dimensions, embedding_text_version, embedding_values)
			VALUES (?, 1, 'COMPLETED', '{lamp}', 'mock', 2, 'v1', '{1,0}')`, moved)
		get(reviewer).want(t, 200, `"aiStatus":"UNAVAILABLE","candidates":[]`)
		run("UPDATE ai_analysis_runs SET report_version = 2 WHERE report_id = ?", moved)

		res := get(reviewer)
		res.want(t, 200, `"aiStatus":"COMPLETED"`)
		var result review.MoveCandidatesResult
		if err := json.Unmarshal(res.body, &result); err != nil {
			t.Fatal(err)
		}
		if len(result.Candidates) != 1 {
			t.Fatalf("expected only eligible target, got %+v", result.Candidates)
		}
		match := result.Candidates[0]
		if match.Ticket.ID != target || match.Ticket.TicketNumber != "TKT-2026-90002" ||
			match.Ticket.Title != "Lamp" || match.Ticket.ConfirmedReportCount != 1 || match.Similarity != 55 {
			t.Fatalf("unexpected match: %+v", match)
		}
	})

	setReviewerTestCampus(ctx, t, db, reviewerID, "SRC")
	send(t, app, "GET", "/api/v1/reviewer/tickets/"+source+"/reports/"+moved+"/move-candidates", "", reviewer).want(t, 403, "FORBIDDEN")
	move(source, moved, target, reviewer).want(t, 403, "FORBIDDEN")
	setReviewerTestCampus(ctx, t, db, reviewerID, "BKN")

	move(source, moved, source, reviewer).want(t, 422, "VALIDATION_ERROR")
	move(source, moved, final, reviewer).want(t, 409, "TICKET_IS_FINAL")
	move(final, finalReport, target, reviewer).want(t, 409, "TICKET_IS_FINAL")
	move(source, moved, target, owner).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	move(source, moved, target, other).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	move(source, moved, target, targetOwner).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	move(source, targetReport, target, reviewer).want(t, 404, "NOT_FOUND")
	run("WITH removed AS (DELETE FROM user_roles WHERE role = 'REVIEWER' AND user_id = ? RETURNING user_id) UPDATE users SET reviewer_campus_id = NULL WHERE id IN (SELECT user_id FROM removed)", ownerID)
	thread(source, owner).want(t, 200, `"canPost":true`)
	thread(target, owner).want(t, 403, "THREAD_ACCESS_DENIED")
	outbox.fail.Store(true)
	move(source, moved, target, reviewer).want(t, 500, "INTERNAL_ERROR")
	thread(source, owner).want(t, 200, `"canPost":true`)
	outbox.fail.Store(false)
	moveStream := reviewLiveStream(ctx, t, address, source, owner)
	move(source, moved, target, reviewer).want(t, 200, "TKT-2026-90002")
	wantLiveTerminal(t, moveStream, "event: access.revoked")
	thread(source, owner).want(t, 403, "THREAD_ACCESS_DENIED")
	thread(target, owner).want(t, 200, `"canPost":true`)
	send(t, app, "GET", "/api/v1/campus/tickets/TKT-2026-90001", "", other).want(t, 200, "REPORT_DETACHED")

	wait := func() {
		t.Helper()
		waitCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if err := service.Wait(waitCtx); err != nil {
			t.Fatal(err)
		}
	}
	assertCount := func(want int, query string, args ...any) {
		t.Helper()
		var count int
		if err := db.DB(ctx).Raw(query, args...).Scan(&count).Error; err != nil || count != want {
			t.Fatalf("expected %d, got %d (%v) for %q", want, count, err, query)
		}
	}
	assertCount(2, "SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id IN ? AND triggered_by_report_id = ? AND status = 'PENDING' AND NOT is_outdated", []string{source, target}, moved)
	release()
	wait()
	assertCount(2, "SELECT count(*) FROM ticket_embeddings WHERE ticket_id IN ?", []string{source, target})
	assertCount(2, "SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id IN ? AND triggered_by_report_id = ? AND status = 'COMPLETED' AND NOT is_outdated", []string{source, target}, moved)
	assertCount(2, "SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id IN ? AND is_outdated", []string{source, target})
	// A late response computed against the previous membership revision must not win.
	err = ticketDB.New(db).UpsertEmbedding(ctx, tickets.TicketEmbedding{
		TicketID: source, TicketRevision: 2, UpdatedAt: now.Add(time.Hour),
		Embedding: report.Embedding{Model: "stale", TextVersion: "v1", Dimensions: 2, Values: []float64{0, 1}},
	})
	if err != nil {
		t.Fatal(err)
	}
	assertCount(1, "SELECT count(*) FROM ticket_embeddings WHERE ticket_id = ? AND embedding_model = 'mock'", source)
	assertCount(2, "SELECT count(*) FROM audit_logs WHERE action = 'MOVE_REPORT' AND entity_id IN ?", []string{source, target})
	assertCount(1, "SELECT count(*) FROM public_activity_events WHERE ticket_id = ? AND type = 'REPORT_ATTACHED'", target)
	assertCount(1, "SELECT count(*) FROM email_notification_logs WHERE event_type = 'REPORT_REASSIGNED' AND report_id = ? AND recipient_user_id = ? AND payload->>'previousTicketNumber' = 'TKT-2026-90001'", moved, ownerID)

	postSplit := func(ticketID, route string, payload any, user *http.Cookie) response {
		t.Helper()
		data, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		return send(t, app, "POST", "/api/v1/reviewer/tickets/"+ticketID+"/split"+route, string(data), user)
	}
	preview := func(ticketID string, ids []string, user *http.Cookie) response {
		return postSplit(ticketID, "/preview", review.SplitPreviewRequest{ReportIDs: ids}, user)
	}
	preview(source, nil, reviewer).want(t, 422, "VALIDATION_ERROR")
	preview(source, []string{targetReport}, reviewer).want(t, 422, "VALIDATION_ERROR")
	preview(source, []string{splitA, splitB, remaining}, reviewer).want(t, 409, "LAST_REPORT_REMAINING_REQUIRED")
	preview(source, []string{splitA}, other).want(t, 403, "SEPARATION_OF_DUTIES_VIOLATION")
	preview(final, []string{finalReport}, reviewer).want(t, 409, "TICKET_IS_FINAL")
	previewOK := preview(source, []string{splitA, splitA, splitB}, reviewer)
	previewOK.want(t, 200, "severityConfidence")
	advice := reviewJSON[review.SplitPreview](t, previewOK)
	if advice.SuggestedCategoryID != nil || !slices.Equal(advice.RecommendedDepartmentIDs, []string{dept}) ||
		advice.SeverityConfidence == nil || *advice.SeverityConfidence != 0.81 {
		t.Fatalf("unexpected advisory fields: %+v", advice)
	}
	input := <-previewInputs
	if len(input.Reports) != 2 || len(input.ActiveCategories) == 0 || len(input.ActiveDepts) == 0 {
		t.Fatalf("unexpected gateway input: %+v", input)
	}
	assertCount(0, "SELECT count(*) FROM audit_logs WHERE action = 'SPLIT_REPORTS'")
	previewOutage.Store(true)
	preview(source, []string{splitA}, reviewer).want(t, 503, "SERVICE_UNAVAILABLE")
	<-previewInputs
	largeSource := seedMetadataTicket(ctx, t, db, "TKT-2026-90004", "CONFIRMED", cat, reviewerID, now)
	largeSelection := make([]string, 0, 51)
	for i := range 52 {
		id := seedReport(100+i, largeSource, otherID, "Gate 7")
		if i < 51 {
			largeSelection = append(largeSelection, id)
		}
	}
	preview(largeSource, largeSelection, reviewer).want(t, 503, "SERVICE_UNAVAILABLE")
	if previewCalls.Load() != 2 || len(previewInputs) != 0 {
		t.Fatal("invalid previews reached the gateway")
	}

	inputSplit := review.SplitTicketInput{
		ReportIDs: []string{splitA, splitB}, PrimaryLocationReportID: splitB,
		Title: " New lamps ", Summary: " Restore lighting ", CategoryID: cat, SeverityFactors: bootstrapFactorInput("HIGH"), DepartmentIDs: []string{dept},
	}
	setReviewerTestCampus(ctx, t, db, reviewerID, "SRC")
	preview(source, []string{splitA}, reviewer).want(t, 403, "FORBIDDEN")
	postSplit(source, "", inputSplit, reviewer).want(t, 403, "FORBIDDEN")
	setReviewerTestCampus(ctx, t, db, reviewerID, "BKN")
	badInput := inputSplit
	badInput.PrimaryLocationReportID = remaining
	postSplit(source, "", badInput, reviewer).want(t, 422, "VALIDATION_ERROR")
	badInput = inputSplit
	badInput.ReportIDs = []string{splitA, splitB, remaining}
	postSplit(source, "", badInput, reviewer).want(t, 409, "LAST_REPORT_REMAINING_REQUIRED")
	var inactiveCategory, inactiveDepartment string
	if err := db.DB(ctx).Raw("SELECT id FROM categories WHERE is_active AND id <> ? ORDER BY id LIMIT 1", cat).Scan(&inactiveCategory).Error; err != nil || inactiveCategory == "" {
		t.Fatalf("find category fixture: %v", err)
	}
	if err := db.DB(ctx).Raw("SELECT id FROM departments WHERE is_active AND id <> ? ORDER BY id LIMIT 1", dept).Scan(&inactiveDepartment).Error; err != nil || inactiveDepartment == "" {
		t.Fatalf("find department fixture: %v", err)
	}
	run("UPDATE categories SET is_active = false WHERE id = ?", inactiveCategory)
	run("UPDATE departments SET is_active = false WHERE id = ?", inactiveDepartment)
	for _, tc := range []struct {
		name, code           string
		category             string
		departments, reports []string
	}{
		{name: "inactive category", code: "CATEGORY_UNAVAILABLE", category: inactiveCategory},
		{name: "missing category", code: "CATEGORY_UNAVAILABLE", category: uuid.NewString()},
		{name: "inactive department", code: "DEPARTMENT_UNAVAILABLE", departments: []string{inactiveDepartment}},
		{name: "missing department", code: "DEPARTMENT_UNAVAILABLE", departments: []string{uuid.NewString()}},
		{name: "empty departments", code: "DEPARTMENT_REQUIRED", departments: []string{}},
		{name: "duplicate departments", code: "VALIDATION_ERROR", departments: []string{dept, dept}},
		{name: "duplicate reports", code: "VALIDATION_ERROR", reports: []string{splitA, splitB, splitB}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := inputSplit
			if tc.category != "" {
				input.CategoryID = tc.category
			}
			if tc.departments != nil {
				input.DepartmentIDs = tc.departments
			}
			if tc.reports != nil {
				input.ReportIDs = tc.reports
			}
			postSplit(source, "", input, reviewer).want(t, 422, tc.code)
		})
	}
	outbox.fail.Store(true)
	postSplit(source, "", inputSplit, reviewer).want(t, 500, "INTERNAL_ERROR")
	assertCount(3, "SELECT count(*) FROM reports WHERE ticket_id = ?", source)
	assertCount(0, "SELECT count(*) FROM tickets WHERE title = 'New lamps'")
	outbox.fail.Store(false)
	res := postSplit(source, "", inputSplit, reviewer)
	res.want(t, 201, "newTicketNumber")
	split := reviewJSON[review.SplitTicketResult](t, res)
	wait()
	assertCount(1, "SELECT count(*) FROM reports WHERE ticket_id = ?", source)
	assertCount(2, "SELECT count(*) FROM reports WHERE ticket_id = ? AND id IN ?", split.NewTicketID, inputSplit.ReportIDs)
	assertCount(1, "SELECT count(*) FROM tickets WHERE id = ? AND status = 'CONFIRMED' AND title = 'New lamps' AND location_name = 'Gate 3' AND location_detail_note = 'Near entrance' AND lat = 13.85 AND lng = 100.56", split.NewTicketID)
	assertCount(1, "SELECT count(*) FROM ticket_department_assignments WHERE ticket_id = ? AND department_id = ? AND NOT is_completed", split.NewTicketID, dept)
	assertCount(1, "SELECT count(*) FROM ticket_embeddings WHERE ticket_id = ?", split.NewTicketID)
	assertCount(1, "SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id = ? AND triggered_by_report_id = ? AND status = 'COMPLETED' AND NOT is_outdated", source, splitB)
	assertCount(0, "SELECT count(*) FROM ticket_ai_reevaluations WHERE ticket_id = ?", split.NewTicketID)
	assertCount(2, "SELECT count(*) FROM audit_logs WHERE action = 'SPLIT_REPORTS' AND entity_id IN ?", []string{source, split.NewTicketID})
	assertCount(2, "SELECT count(*) FROM email_notification_logs WHERE event_type = 'REPORT_REASSIGNED' AND ticket_id = ? AND recipient_user_id = ?", split.NewTicketID, otherID)
	run("WITH removed AS (DELETE FROM user_roles WHERE role = 'REVIEWER' AND user_id = ? RETURNING user_id) UPDATE users SET reviewer_campus_id = NULL WHERE id IN (SELECT user_id FROM removed)", otherID)
	thread(source, other).want(t, 200, `"canPost":true`)
	move(source, remaining, target, reviewer).want(t, 409, "LAST_REPORT_USE_MERGE")

	inputSplit.ReportIDs, inputSplit.PrimaryLocationReportID = []string{moved}, moved
	splitStream := reviewLiveStream(ctx, t, address, target, owner)
	postSplit(target, "", inputSplit, reviewer).want(t, 201, `"movedReportCount":1`)
	wantLiveTerminal(t, splitStream, "event: access.revoked")
	wait()
	var deliveries []notification.Delivery
	for range 5 {
		found, err := outbox.repo.DeliverNext(ctx, func(_ context.Context, delivery notification.Delivery) error {
			deliveries = append(deliveries, delivery)
			return nil
		})
		if err != nil || (len(deliveries) < 3 && !found) {
			t.Fatalf("outbox delivery failed: %t %v", found, err)
		}
	}
	if len(deliveries) != 3 {
		t.Fatalf("expected three current links, delivered %d", len(deliveries))
	}

	currentA := seedReport(7, source, otherID, "A")
	currentB := seedReport(8, target, targetOwnerID, "B")
	updates := make(chan response, 3)
	start := make(chan struct{})
	go func() { <-start; updates <- move(source, currentA, target, reviewer) }()
	go func() { <-start; updates <- move(target, currentB, source, reviewer) }()
	go func() {
		<-start
		updates <- send(t, app, "PATCH", "/api/v1/reviewer/tickets/"+target,
			fmt.Sprintf(`{"title":"Updated","summary":"Summary","categoryId":%q,"severityFactors":{"safetyRisk":0,"operationalImpact":0,"affectedScope":0,"urgency":0}}`, cat), reviewer)
	}()
	close(start)
	for range 3 {
		select {
		case update := <-updates:
			update.want(t, 200, "")
		case <-time.After(10 * time.Second):
			t.Fatal("concurrent reassignment and Ticket update did not finish")
		}
	}
	wait()
	assertCount(2, "SELECT count(*) FROM reports WHERE ticket_id = ?", source)
	assertCount(2, "SELECT count(*) FROM reports WHERE ticket_id = ?", target)

	t.Run("bounce back sends only the latest notification", func(t *testing.T) {
		run("DELETE FROM email_notification_logs WHERE event_type = 'REPORT_REASSIGNED'")
		bounce := seedReport(9, source, ownerID, "Bounce")
		move(source, bounce, target, reviewer).want(t, 200, "")
		assertCount(1, "SELECT count(*) FROM email_notification_logs WHERE report_id = ? AND ticket_id = ? AND status = 'PENDING'", bounce, target)
		move(target, bounce, source, reviewer).want(t, 200, "")
		move(source, bounce, target, reviewer).want(t, 200, "")
		wait()
		assertCount(2, "SELECT count(*) FROM email_notification_logs WHERE report_id = ? AND status = 'FAILED' AND last_error = ?", bounce, notification.IneligibleRecipient)
		// Make any obsolete retryable failures immediately eligible for a retry.
		run("UPDATE email_notification_logs SET last_attempt_at = clock_timestamp() - interval '10 minutes' WHERE report_id = ?", bounce)
		var delivered []notification.Delivery
		for range 4 {
			found, err := outbox.repo.DeliverNext(ctx, func(_ context.Context, item notification.Delivery) error {
				delivered = append(delivered, item)
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if !found {
				break
			}
		}
		if len(delivered) != 1 {
			t.Fatalf("expected one reassignment email, got %d", len(delivered))
		}
		var payload struct {
			PreviousTicketNumber string
		}
		if err := json.Unmarshal(delivered[0].Payload, &payload); err != nil || payload.PreviousTicketNumber != "TKT-2026-90001" {
			t.Fatalf("unexpected reassignment payload: %+v (%v)", payload, err)
		}
		assertCount(1, "SELECT count(*) FROM email_notification_logs WHERE id = ? AND report_id = ? AND ticket_id = ? AND status = 'SENT'", delivered[0].ID, bounce, target)
	})

	t.Run("inactive owner does not receive Move or Split email", func(t *testing.T) {
		run("UPDATE users SET is_active = false WHERE id = ?", ownerID)
		t.Cleanup(func() { run("UPDATE users SET is_active = true WHERE id = ?", ownerID) })
		inactiveReport := seedReport(10, source, ownerID, "Inactive owner")
		move(source, inactiveReport, target, reviewer).want(t, 200, "")
		wait()
		assertCount(1, "SELECT count(*) FROM reports WHERE id = ? AND ticket_id = ?", inactiveReport, target)
		assertCount(0, "SELECT count(*) FROM email_notification_logs WHERE report_id = ?", inactiveReport)
		input := inputSplit
		input.ReportIDs, input.PrimaryLocationReportID = []string{inactiveReport}, inactiveReport
		response := postSplit(target, "", input, reviewer)
		response.want(t, 201, "")
		wait()
		result := reviewJSON[review.SplitTicketResult](t, response)
		assertCount(1, "SELECT count(*) FROM reports WHERE id = ? AND ticket_id = ?", inactiveReport, result.NewTicketID)
		assertCount(0, "SELECT count(*) FROM email_notification_logs WHERE report_id = ?", inactiveReport)
	})

	t.Run("rollback rejects both reassignment event types", func(t *testing.T) {
		goose := func(wantFailure bool, args ...string) {
			t.Helper()
			limit, cancel := context.WithTimeout(ctx, 3*time.Minute)
			defer cancel()
			command := exec.CommandContext(limit, "go", append([]string{
				"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations",
			}, args...)...)
			command.Dir = "../.."
			command.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
			output, err := command.CombinedOutput()
			safeOutput := strings.ReplaceAll(string(output), dsn, "[database URL]")
			if (!wantFailure && err != nil) || (wantFailure && (err == nil ||
				!strings.Contains(safeOutput, "Cannot downgrade while report reassignment events exist"))) {
				t.Fatalf("unexpected Goose %v result: %v\n%s", args, err, safeOutput)
			}
		}
		const predecessor = "20261203074732"
		goose(false, "down-to", "20261203145304")
		run("DELETE FROM public_activity_events WHERE type = 'REPORT_DETACHED'")
		goose(true, "down-to", predecessor)
		run("DELETE FROM email_notification_logs WHERE event_type = 'REPORT_REASSIGNED'")
		run(`INSERT INTO public_activity_events (ticket_id, type, actor_id, actor_role, summary)
			 VALUES (?, 'REPORT_DETACHED', ?, 'REVIEWER', 'Test rollback guard')`, source, reviewerID)
		goose(true, "down-to", predecessor)
		run("DELETE FROM public_activity_events WHERE type = 'REPORT_DETACHED'")
		goose(false, "down-to", predecessor)
		goose(false, "up-to", "20261203145304")
	})
}
