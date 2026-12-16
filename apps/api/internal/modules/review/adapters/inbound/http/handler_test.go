package http

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identityapp "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/application"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type sessionStore struct {
	identityapp.Repository
	role identity.Role
}

func (s sessionStore) BySession(context.Context, string, time.Time) (identity.User, error) {
	user := identity.User{ID: "reviewer", IsActive: true, Roles: []identity.Role{s.role}}
	if s.role == identity.Reviewer {
		campus := "b5500000-0000-4000-8000-000000000001"
		user.ReviewerCampusID = &campus
	}
	return user, nil
}

type queueStore struct{ app.QueryStore }

func (queueStore) Queue(context.Context, string, app.QueueFilter, pagination.Query) ([]app.QueueItem, int64, error) {
	return nil, 0, nil
}
func (queueStore) Counts(context.Context, string) (app.QueueCounts, error) {
	return app.QueueCounts{}, nil
}

func (queueStore) RequireTicketCampus(context.Context, string, string) error { return nil }
func (queueStore) ConfirmedReporterIDs(context.Context, string) ([]string, error) {
	return nil, nil
}

type moveCandidatesStore struct{ app.ReassignmentStore }

func (moveCandidatesStore) Snapshot(ctx context.Context, read func(context.Context) error) error {
	return read(ctx)
}

func (moveCandidatesStore) TicketStatus(context.Context, string) (ticket.TicketStatus, error) {
	return ticket.Confirmed, nil
}

func (moveCandidatesStore) SelectedConfirmedReports(_ context.Context, _ string, ids []string) ([]report.Report, error) {
	return []report.Report{{ID: ids[0], ReporterID: "owner"}}, nil
}

const origin = "http://localhost:3000"
const prefix = "/api/v1/reviewer"
const reportID = "b8b85caf-83f7-4e13-ba54-66c468ba260f"

func testServer(role identity.Role) (*fiber.App, *http.Cookie) {
	const secret = "test-session-secret"
	const cookieName = "ku_spot_session"
	const token = "test-session-token"
	signer := hmac.New(sha256.New, []byte(secret))
	_, _ = signer.Write([]byte(cookieName + ":" + token))
	cookie := &http.Cookie{Name: cookieName, Value: token + "." + base64.RawURLEncoding.EncodeToString(signer.Sum(nil))}
	session := identityapp.New(sessionStore{role: role}, nil, nil, nil, "", time.Now)
	handler := auth.New(session, nil, config.Auth{AppBaseURL: origin, SessionSecret: secret}, time.Now)
	appServer := platform.NewServer(nil, nil)
	service := app.New(nil, nil, queueStore{}, nil, nil, nil, nil, nil, nil, time.Now)
	service.SetReassignment(moveCandidatesStore{}, nil)
	Register(appServer.Group("/api/v1"), service, handler)
	return appServer, cookie
}

type errorBody struct {
	Error struct {
		Code    string
		Details map[string]int
	}
}

func request(t *testing.T, server *fiber.App, cookie *http.Cookie, method, path, body, requestOrigin string, status int, code string) errorBody {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), method, path, strings.NewReader(body))
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if requestOrigin != "" {
		req.Header.Set("Origin", requestOrigin)
	}
	res, err := server.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	var got errorBody
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != status || got.Error.Code != code {
		t.Fatalf("%s %s returned %d %q, want %d %q", method, path, res.StatusCode, got.Error.Code, status, code)
	}
	return got
}

func TestReviewerMiddleware(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		role                 identity.Role
		authenticated        bool
		method, path, origin string
		status               int
		code                 string
	}{
		{"guest", identity.Reviewer, false, "GET", "/queue", "", 401, "UNAUTHENTICATED"},
		{"reporter", identity.Reporter, true, "GET", "/queue", "", 403, "FORBIDDEN"},
		{"admin", identity.Administrator, true, "GET", "/queue", "", 403, "ADMIN_NON_OPERATIONAL"},
		{"reviewer", identity.Reviewer, true, "GET", "/queue", "", 200, ""},
		{"write origin", identity.Reviewer, true, "POST", "/reports/" + reportID + "/reject", "https://invalid.example", 403, "FORBIDDEN"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server, cookie := testServer(tc.role)
			if !tc.authenticated {
				cookie = nil
			}
			request(t, server, cookie, tc.method, prefix+tc.path, "", tc.origin, tc.status, tc.code)
		})
	}
}

func TestMoveCandidatesRequest(t *testing.T) {
	const path = prefix + "/tickets/" + reportID + "/reports/" + reportID + "/move-candidates"
	server, cookie := testServer(identity.Reviewer)
	request(t, server, nil, http.MethodGet, path, "", "", 401, "UNAUTHENTICATED")
	for _, tc := range []struct {
		role identity.Role
		code string
	}{{identity.Reporter, "FORBIDDEN"}, {identity.Administrator, "ADMIN_NON_OPERATIONAL"}} {
		otherServer, otherCookie := testServer(tc.role)
		request(t, otherServer, otherCookie, http.MethodGet, path, "", "", 403, tc.code)
	}
	for _, invalidPath := range []string{
		prefix + "/tickets/bad/reports/" + reportID + "/move-candidates",
		prefix + "/tickets/" + reportID + "/reports/bad/move-candidates",
	} {
		request(t, server, cookie, http.MethodGet, invalidPath, "", "", 400, "INVALID_REQUEST")
	}

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil)
	req.AddCookie(cookie)
	res, err := server.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	var body app.MoveCandidatesResult
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != 200 || body.AIStatus != "UNAVAILABLE" || body.Candidates == nil || len(body.Candidates) != 0 {
		t.Fatalf("got status %d, body %+v", res.StatusCode, body)
	}
	if res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("X-Request-Id") == "" {
		t.Fatalf("unexpected response headers: %v", res.Header)
	}
}

func TestReassignmentMiddleware(t *testing.T) {
	for _, route := range []struct{ name, path string }{
		{name: "move", path: "/tickets/" + reportID + "/reports/" + reportID + "/move"},
		{name: "preview split", path: "/tickets/" + reportID + "/split/preview"},
		{name: "split", path: "/tickets/" + reportID + "/split"},
	} {
		t.Run(route.name, func(t *testing.T) {
			for _, tc := range []struct {
				name   string
				role   identity.Role
				origin string
				status int
				code   string
			}{
				{name: "guest", origin: origin, status: 401, code: "UNAUTHENTICATED"},
				{name: "reporter", role: identity.Reporter, origin: origin, status: 403, code: "FORBIDDEN"},
				{name: "staff", role: identity.Staff, origin: origin, status: 403, code: "FORBIDDEN"},
				{name: "bad origin", role: identity.Reviewer, origin: "https://invalid.example", status: 403, code: "FORBIDDEN"},
				{name: "admin", role: identity.Administrator, origin: origin, status: 403, code: "ADMIN_NON_OPERATIONAL"},
			} {
				t.Run(tc.name, func(t *testing.T) {
					server, cookie := testServer(tc.role)
					if tc.role == "" {
						cookie = nil
					}
					request(t, server, cookie, http.MethodPost, prefix+route.path, "{}", tc.origin, tc.status, tc.code)
				})
			}
		})
	}
}

func TestReviewerRequestValidation(t *testing.T) {
	server, cookie := testServer(identity.Reviewer)
	for _, tc := range []struct{ method, path, body string }{
		{"GET", "/queue?q=%00", ""},
		{"GET", "/queue?reportNumber=bad", ""},
		{"GET", "/queue?aiStatus=bad", ""},
		{"GET", "/queue?page=0", ""},
		{"GET", "/tickets?q=%00", ""},
		{"GET", "/tickets?pageSize=24", ""},
		{"GET", "/tickets?status=bad", ""},
		{"GET", "/tickets?severity=bad", ""},
		{"GET", "/tickets/bad", ""},
		{"POST", "/reports/bad/confirm-new", "{}"},
		{"POST", "/reports/" + reportID + "/confirm-existing", `{"targetTicketId":"bad"}`},
		{"POST", "/tickets/" + reportID + "/reports/bad/move", `{"targetTicketId":"` + reportID + `"}`},
		{"POST", "/tickets/" + reportID + "/reports/" + reportID + "/move", `{"targetTicketId":"bad"}`},
		{"POST", "/tickets/" + reportID + "/split/preview", `{"reportIds":["bad"]}`},
		{"POST", "/tickets/" + reportID + "/split", `{"primaryLocationReportId":"bad"}`},
		{"POST", "/tickets/merge/preview", `{"sourceTicketId":"bad","targetTicketId":"` + reportID + `"}`},
		{"POST", "/tickets/merge", `{"sourceTicketId":"` + reportID + `","targetTicketId":"bad","title":"x","summary":"y","categoryId":"` + reportID + `","severity":"HIGH","departmentIds":["` + reportID + `"]}`},
		{"PUT", "/tickets/" + reportID + "/departments", `{"departmentIds":["bad"]}`},
	} {
		t.Run(tc.method+tc.path+tc.body, func(t *testing.T) {
			request(t, server, cookie, tc.method, prefix+tc.path, tc.body, origin, 400, "INVALID_REQUEST")
		})
	}
}

func TestRetiredCorrectionRoute(t *testing.T) {
	server, cookie := testServer(identity.Reviewer)
	request(t, server, cookie, http.MethodPatch, prefix+"/reports/"+reportID+"/correction", "{}", origin, http.StatusNotFound, "NOT_FOUND")
}

func TestReviewerErrorMapping(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{apperror.Invalid, 400, "INVALID_REQUEST"}, {apperror.Unauthenticated, 401, "UNAUTHENTICATED"},
		{apperror.Forbidden, 403, "FORBIDDEN"}, {report.ErrAdmin, 403, "ADMIN_NON_OPERATIONAL"},
		{domain.ErrSoD, 403, "SEPARATION_OF_DUTIES_VIOLATION"}, {report.ErrNotFound, 404, "NOT_FOUND"},
		{ticket.ErrNotFound, 404, "NOT_FOUND"}, {ticket.ErrFinal, 409, "TICKET_IS_FINAL"},
		{report.ErrTransition, 409, "TRANSITION_FORBIDDEN"}, {domain.StaleVersion{Expected: 1, Current: 2}, 409, "STALE_REPORT_VERSION"},
		{domain.ErrLastReportUseMerge, 409, "LAST_REPORT_USE_MERGE"},
		{domain.ErrLastReportRemaining, 409, "LAST_REPORT_REMAINING_REQUIRED"},
		{domain.ErrStaleReevaluation, 409, "STALE_REEVALUATION"},
		{domain.ErrReasonRequired, 422, "REJECTION_REASON_REQUIRED"}, {ticket.ErrDepartmentRequired, 422, "DEPARTMENT_REQUIRED"},
		{domain.ErrDepartmentUnavailable, 422, "DEPARTMENT_UNAVAILABLE"}, {domain.ErrCategoryUnavailable, 422, "CATEGORY_UNAVAILABLE"},
		{domain.ErrInvalid, 422, "VALIDATION_ERROR"},
		{fmt.Errorf("completed re-evaluation is missing severity details: %w", domain.ErrInvalid), 422, "VALIDATION_ERROR"},
		{report.ErrInvalid, 422, "VALIDATION_ERROR"}, {errors.New("unknown"), 500, "INTERNAL_ERROR"},
		{context.DeadlineExceeded, 503, "SERVICE_UNAVAILABLE"},
	} {
		t.Run(tc.err.Error(), func(t *testing.T) {
			server := platform.NewServer(nil, nil)
			server.Get(prefix, func(_ fiber.Ctx) error { return mapError(tc.err) })
			got := request(t, server, nil, "GET", prefix, "", "", tc.status, tc.code)
			if tc.code == "STALE_REPORT_VERSION" && (got.Error.Details["expectedVersion"] != 1 || got.Error.Details["currentVersion"] != 2) {
				t.Fatalf("missing version details: %+v", got.Error)
			}
		})
	}
}

func TestSeverityWriteRoutesRejectRawSeverity(t *testing.T) {
	server, cookie := testServer(identity.Reviewer)
	for _, route := range []struct{ method, path string }{
		{"POST", "/reports/" + reportID + "/confirm-new"},
		{"POST", "/reports/" + reportID + "/confirm-existing"},
		{"PATCH", "/tickets/" + reportID},
		{"POST", "/tickets/merge"},
		{"POST", "/tickets/" + reportID + "/split"},
		{"POST", "/tickets/" + reportID + "/reevaluations/" + reportID + "/apply"},
	} {
		t.Run(route.path, func(t *testing.T) {
			request(t, server, cookie, route.method, prefix+route.path, `{"severity":"HIGH"}`, origin, 400, "INVALID_REQUEST")
		})
	}
}
