package bootstrap

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	ticketDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func TestReportAIInjectsActiveSeverityPolicy(t *testing.T) {
	t.Parallel()
	var seenPaths []string
	var seenBodies []map[string]any

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode request body: %v", err)
		}
		seenPaths = append(seenPaths, r.URL.Path)
		seenBodies = append(seenBodies, body)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/triage/analyze":
			_, _ = w.Write([]byte(`{"request_id":"r1","provider":"mock","model":"m","latency_ms":1,"keywords":[],"severity":{"level":"HIGH","risk_score":1.8,"factors":{"safety_risk":2,"operational_impact":2,"affected_scope":1,"urgency":1},"safety_override_triggered":false,"confidence":0.9,"reason":"ok"}}`))
		case "/v1/triage/summarize-ticket", "/v1/triage/merge-tickets":
			_, _ = w.Write([]byte(`{"request_id":"r2","provider":"mock","model":"m","latency_ms":1,"ticket_title":"T","ticket_description":"D","severity":{"level":"HIGH","risk_score":1.8,"factors":{"safety_risk":2,"operational_impact":2,"affected_scope":1,"urgency":1},"safety_override_triggered":false,"confidence":0.9,"reason":"ok"},"recommended_departments":[],"keywords":[]}`))
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer server.Close()

	custom := ticketDomain.SeverityPolicy{
		Weights:                   ticketDomain.SeverityWeights{SafetyRisk: 0.55, OperationalImpact: 0.20, AffectedScope: 0.15, Urgency: 0.10},
		Thresholds:                ticketDomain.SeverityThresholds{Medium: 0.70, High: 1.45, Critical: 2.25},
		SafetyOverride:            false,
		DepartmentMinConfidence:   0.60,
		MaxRecommendedDepartments: 2,
		FactorGuide: &ticketDomain.SeverityFactorGuide{
			OperationalImpact: &ticketDomain.FactorScoreGuide{Score2: "Affects main academic buildings"},
			SafetyRisk:        &ticketDomain.FactorScoreGuide{Score3: "Immediate hazard to life or fire risk"},
		},
	}
	adapter := reportAI{
		client: ai.NewClient(server.URL, ""),
		activePolicy: func(context.Context) ticketDomain.SeverityPolicy {
			return custom
		},
	}

	if _, err := adapter.Analyze(t.Context(), reports.AnalyzeInput{Title: "Water leak", Description: "Floor wet"}); err != nil {
		t.Fatalf("Analyze: %v", err)
	}
	if _, err := adapter.SummarizeTicket(t.Context(), review.ReevaluationInput{
		Reports: []review.ReevaluationReportInput{{ReportID: "r1", Title: "Water leak", Description: "Floor wet"}},
	}); err != nil {
		t.Fatalf("SummarizeTicket: %v", err)
	}
	if _, err := adapter.MergeTickets(t.Context(), review.MergePreviewInput{
		Target: review.MergeTicketContext{ID: "t1", Title: "A", Summary: "B", Severity: "MEDIUM"},
		Source: review.MergeTicketContext{ID: "t2", Title: "C", Summary: "D", Severity: "HIGH"},
	}); err != nil {
		t.Fatalf("MergeTickets: %v", err)
	}
	if _, err := adapter.PreviewSplitTickets(t.Context(), review.SplitPreviewInput{
		Reports: []review.ReevaluationReportInput{{ReportID: "r1", Title: "Water leak", Description: "Floor wet"}},
	}); err != nil {
		t.Fatalf("PreviewSplitTickets: %v", err)
	}

	if len(seenPaths) != 4 {
		t.Fatalf("expected 4 AI calls, got %d", len(seenPaths))
	}
	tax, ok := seenBodies[0]["taxonomy"].(map[string]any)
	if !ok {
		t.Fatalf("expected taxonomy map in analyze body: %#v", seenBodies[0])
	}
	if tax["safety_override"] != false {
		t.Fatalf("expected safety_override=false in analyze, got %#v", tax["safety_override"])
	}
	for i, body := range []map[string]any{tax, seenBodies[1], seenBodies[2], seenBodies[3]} {
		weights, ok := body["severity_weights"].(map[string]any)
		if !ok || weights["safety_risk"] != 0.55 {
			t.Fatalf("call %d missing custom severity_weights: %#v", i, body["severity_weights"])
		}
		thresholds, ok := body["severity_thresholds"].(map[string]any)
		if !ok || thresholds["high"] != 1.45 {
			t.Fatalf("call %d missing custom severity_thresholds: %#v", i, body["severity_thresholds"])
		}
		if body["safety_override"] != false {
			t.Fatalf("call %d expected safety_override=false, got %#v", i, body["safety_override"])
		}
		fg, ok := body["severity_factor_guide"].(map[string]any)
		if !ok {
			t.Fatalf("call %d missing custom severity_factor_guide: %#v", i, body["severity_factor_guide"])
		}
		sr, ok := fg["safety_risk"].(map[string]any)
		if !ok || sr["3"] != "Immediate hazard to life or fire risk" {
			t.Fatalf("call %d missing custom safety_risk guide: %#v", i, fg)
		}
		if body["department_min_confidence"] != 0.60 {
			t.Fatalf("call %d expected department_min_confidence=0.60, got %#v", i, body["department_min_confidence"])
		}
		if body["max_recommended_departments"] != float64(2) {
			t.Fatalf("call %d expected max_recommended_departments=2, got %#v", i, body["max_recommended_departments"])
		}
	}
}

func TestAIPolicyHTTPPostgres(t *testing.T) {
	db := testDatabase(t)
	app := platform.NewServer(nil, nil)
	settings := config.Auth{AppBaseURL: "http://localhost:3000", BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, _, auditSvc := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"admin": account("admin@ku.th", "admin"),
		"user":  account("user@ku.th", "user"),
	}}, time.Now)
	registerAIPolicy(app, db, auth, auditSvc, time.Now)

	_, admin := login(t, app, "admin", "")
	_, regular := login(t, app, "user", "")
	adminID, _ := me(t, app, admin)

	// RBAC check
	send(t, app, "GET", "/api/v1/admin/ai-policies", "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", "/api/v1/admin/ai-policies", "", regular).want(t, 403, "FORBIDDEN")
	send(t, app, "GET", "/api/v1/admin/ai-policies", "", admin).want(t, 200, `"version":1`)
	regularID, _ := me(t, app, regular)
	send(t, app, "PATCH", "/api/v1/admin/users/"+regularID,
		`{"roles":["CAMPUS_ADMINISTRATOR"],"adminCampusId":"b5500000-0000-4000-8000-000000000001"}`, admin).
		want(t, 200, "CAMPUS_ADMINISTRATOR")
	send(t, app, "GET", "/api/v1/admin/ai-policies", "", regular).want(t, 403, "FORBIDDEN")
	send(t, app, "GET", "/api/v1/admin/ai-settings/model", "", regular).want(t, 403, "FORBIDDEN")

	// Seed 12 confirmed tickets with linked completed AI analysis runs & severity details
	var categoryID string
	if err := db.DB(t.Context()).Table("categories").Select("id").Limit(1).Scan(&categoryID).Error; err != nil || categoryID == "" {
		t.Fatalf("load seeded category: %v", err)
	}
	baseTime := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	for i := range 12 {
		sev := "MEDIUM"
		safety, impact, scope, urgency := 1, 2, 1, 1
		switch i % 3 {
		case 0:
			sev = "CRITICAL"
			safety, impact, scope, urgency = 3, 2, 2, 2
		case 1:
			sev = "HIGH"
			safety, impact, scope, urgency = 1, 3, 2, 2
		}
		confirmedAt := baseTime.Add(time.Duration(i) * time.Hour)
		var ticketID string
		if err := db.DB(t.Context()).Raw(`
			INSERT INTO tickets (
				ticket_number, title, summary, status, severity, category_id,
				location_name, lat, lng, confirmed_by, confirmed_at,
				safety_risk, operational_impact, affected_scope, urgency,
				risk_score, safety_override_triggered, severity_policy_snapshot
			) VALUES (?, ?, ?, 'CONFIRMED', ?, ?, 'KU', 13.847, 100.57, ?, ?, ?, ?, ?, ?, 1.5, false, '{}')
			RETURNING id
		`,
			fmt.Sprintf("TKT-2026-99%03d", i),
			fmt.Sprintf("Sample ticket %d", i),
			"Summary",
			sev,
			categoryID,
			adminID,
			confirmedAt,
			safety, impact, scope, urgency,
		).Scan(&ticketID).Error; err != nil {
			t.Fatalf("insert sample ticket %d: %v", i, err)
		}
		var reportID string
		if err := db.DB(t.Context()).Raw(`
			INSERT INTO reports (
				report_number, reporter_id, title, description, location_name, lat, lng,
				status, version, ticket_id, created_at, submitted_at
			) VALUES (?, ?, ?, 'Desc', 'KU', 13.847, 100.57, 'CONFIRMED', 1, ?, ?, ?)
			RETURNING id
		`,
			fmt.Sprintf("RPT-2026-99%03d", i),
			adminID,
			fmt.Sprintf("Sample report %d", i),
			ticketID,
			confirmedAt.Add(-10*time.Minute),
			confirmedAt.Add(-8*time.Minute),
		).Scan(&reportID).Error; err != nil {
			t.Fatalf("insert sample report %d: %v", i, err)
		}
		var runID string
		if err := db.DB(t.Context()).Raw(`
			INSERT INTO ai_analysis_runs (
				report_id, report_version, status, is_outdated, created_at
			) VALUES (?, 1, 'COMPLETED', false, ?)
			RETURNING id
		`, reportID, confirmedAt.Add(-5*time.Minute)).Scan(&runID).Error; err != nil {
			t.Fatalf("insert ai_analysis_run %d: %v", i, err)
		}
		if err := db.DB(t.Context()).Exec(`
			INSERT INTO ai_analysis_severity_details (
				analysis_run_id, risk_score, safety_risk, operational_impact, affected_scope, urgency,
				safety_override_triggered, confidence
			) VALUES (?, 1.5, ?, ?, ?, ?, false, 0.9)
		`, runID, safety, impact, scope, urgency).Error; err != nil {
			t.Fatalf("insert ai_analysis_severity_details %d: %v", i, err)
		}
	}

	// CSRF Origin check
	badOriginReq := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/admin/ai-policies/simulate", strings.NewReader(`{}`))
	badOriginReq.Header.Set("Origin", "https://evil.example")
	badOriginReq.Header.Set("Content-Type", "application/json")
	badOriginReq.AddCookie(admin)
	badOriginRes, err := app.Test(badOriginReq)
	if err != nil {
		t.Fatalf("bad origin request: %v", err)
	}
	_ = badOriginRes.Body.Close()
	if badOriginRes.StatusCode != 403 {
		t.Fatalf("expected 403 for untrusted origin, got %d", badOriginRes.StatusCode)
	}

	// Simulate candidate policy (omitted safetyOverride -> 400, invalid penalty -> 422)
	send(t, app, "POST", "/api/v1/admin/ai-policies/simulate", `{
		"weights":{"safetyRisk":0.20,"operationalImpact":0.40,"affectedScope":0.25,"urgency":0.15},
		"thresholds":{"medium":0.75,"high":1.50,"critical":2.25}
	}`, admin).want(t, 400, "INVALID_REQUEST")
	send(t, app, "POST", "/api/v1/admin/ai-policies/simulate", `{
		"weights":{"safetyRisk":0.20,"operationalImpact":0.40,"affectedScope":0.25,"urgency":0.15},
		"thresholds":{"medium":0.75,"high":1.50,"critical":2.25},
		"safetyOverride":true,
		"underTriagePenalty":0.5
	}`, admin).want(t, 422, "INVALID_SEVERITY_POLICY")

	// Simulate candidate policy
	send(t, app, "POST", "/api/v1/admin/ai-policies/simulate", `{
		"weights":{"safetyRisk":0.20,"operationalImpact":0.40,"affectedScope":0.25,"urgency":0.15},
		"thresholds":{"medium":0.75,"high":1.50,"critical":2.25},
		"safetyOverride":true
	}`, admin).want(t, 200, `"totalSamples":12`)

	// Invalid thresholds rejected with 422
	send(t, app, "POST", "/api/v1/admin/ai-policies/simulate", `{
		"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},
		"thresholds":{"medium":1.8,"high":1.6,"critical":2.35},
		"safetyOverride":true
	}`, admin).want(t, 422, "INVALID_SEVERITY_POLICY")

	// Apply new policy version (creates v2)
	applied := send(t, app, "POST", "/api/v1/admin/ai-policies", `{
		"weights":{"safetyRisk":0.20,"operationalImpact":0.40,"affectedScope":0.25,"urgency":0.15},
		"thresholds":{"medium":0.75,"high":1.50,"critical":2.25},
		"safetyOverride":true,
		"factorGuide":{"safetyRisk":{"3":"  Exposed live electrical wire  "}},
		"departmentMinConfidence":0.55,
		"maxRecommendedDepartments":4,
		"note":"Calibrated from December tickets"
	}`, admin)
	applied.want(t, 201, `"version":2`)
	applied.want(t, 201, `"isActive":true`)
	applied.want(t, 201, `"3":"Exposed live electrical wire"`)
	applied.want(t, 201, `"departmentMinConfidence":0.55`)
	applied.want(t, 201, `"maxRecommendedDepartments":4`)

	// Audit log recorded APPLY_AI_SEVERITY_POLICY
	send(t, app, "GET", "/api/v1/admin/audit-logs?entityType=AI_POLICY&action=APPLY_AI_SEVERITY_POLICY", "", admin).
		want(t, 200, `"action":"APPLY_AI_SEVERITY_POLICY"`)

	// Find v1 ID and roll back via activate
	stateResp := send(t, app, "GET", "/api/v1/admin/ai-policies", "", admin)
	var state struct {
		History []struct {
			ID      string `json:"id"`
			Version int    `json:"version"`
		} `json:"history"`
	}
	if err := json.Unmarshal([]byte(stateResp.body), &state); err != nil {
		t.Fatalf("unmarshal state: %v", err)
	}
	var v1ID string
	for _, h := range state.History {
		if h.Version == 1 {
			v1ID = h.ID
			break
		}
	}
	if v1ID == "" {
		t.Fatal("expected v1 in policy history")
	}
	activated := send(t, app, "POST", "/api/v1/admin/ai-policies/"+v1ID+"/activate", "", admin)
	activated.want(t, 200, `"version":1`)
	activated.want(t, 200, `"isActive":true`)
	send(t, app, "GET", "/api/v1/admin/audit-logs?entityType=AI_POLICY&action=ACTIVATE_AI_SEVERITY_POLICY", "", admin).
		want(t, 200, `"action":"ACTIVATE_AI_SEVERITY_POLICY"`)
}

func TestAdminAIModelSettingsIntegration(t *testing.T) {
	db := testDatabase(t)
	app := platform.NewServer(nil, nil)
	settings := config.Auth{AppBaseURL: "http://localhost:3000", BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, _, auditSvc := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"admin": account("admin@ku.th", "admin"),
		"user":  account("user@ku.th", "user"),
	}}, time.Now)
	registerAIPolicy(app, db, auth, auditSvc, time.Now)

	_, admin := login(t, app, "admin", "")
	_, reporter := login(t, app, "user", "")

	// Unauthenticated & non-admin RBAC checks
	send(t, app, "GET", "/api/v1/admin/ai-settings/model", "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "PATCH", "/api/v1/admin/ai-settings/model", `{"triageModel":"gemini-3.5-pro"}`).want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", "/api/v1/admin/ai-settings/model", "", reporter).want(t, 403, "FORBIDDEN")
	send(t, app, "PATCH", "/api/v1/admin/ai-settings/model", `{"triageModel":"gemini-3.5-pro"}`, reporter).want(t, 403, "FORBIDDEN")

	// CSRF Origin check
	badOriginReq := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "/api/v1/admin/ai-settings/model", strings.NewReader(`{"triageModel":"gemini-3.5-pro"}`))
	badOriginReq.Header.Set("Origin", "https://evil.example")
	badOriginReq.Header.Set("Content-Type", "application/json")
	badOriginReq.AddCookie(admin)
	badOriginRes, err := app.Test(badOriginReq)
	if err != nil {
		t.Fatalf("bad origin request: %v", err)
	}
	_ = badOriginRes.Body.Close()
	if badOriginRes.StatusCode != 403 {
		t.Fatalf("expected 403 for untrusted origin, got %d", badOriginRes.StatusCode)
	}

	// Initial GET returns seeded default
	send(t, app, "GET", "/api/v1/admin/ai-settings/model", "", admin).
		want(t, 200, `"triageModel":"gemini-3.5-flash-lite"`)

	// Unallowlisted model -> 422 INVALID_AI_MODEL
	send(t, app, "PATCH", "/api/v1/admin/ai-settings/model", `{"triageModel":"gpt-4o"}`, admin).
		want(t, 422, "INVALID_AI_MODEL")

	// Valid update persists and writes audit log
	updated := send(t, app, "PATCH", "/api/v1/admin/ai-settings/model", `{"triageModel":"gemini-3.5-pro"}`, admin)
	updated.want(t, 200, `"triageModel":"gemini-3.5-pro"`)
	var firstUpdated struct {
		UpdatedAt string `json:"updatedAt"`
	}
	if err := json.Unmarshal([]byte(updated.body), &firstUpdated); err != nil {
		t.Fatalf("unmarshal updated settings: %v", err)
	}

	send(t, app, "GET", "/api/v1/admin/ai-settings/model", "", admin).
		want(t, 200, `"triageModel":"gemini-3.5-pro"`)
	auditResp := send(t, app, "GET", "/api/v1/admin/audit-logs?entityType=AI_POLICY&action=UPDATE_AI_MODEL_SETTING", "", admin)
	auditResp.want(t, 200, `"triageModel":"gemini-3.5-pro"`)

	// No-op PATCH with same model preserves updatedAt and does not add duplicate audit log
	noop := send(t, app, "PATCH", "/api/v1/admin/ai-settings/model", `{"triageModel":"gemini-3.5-pro"}`, admin)
	noop.want(t, 200, `"triageModel":"gemini-3.5-pro"`)
	var noopUpdated struct {
		UpdatedAt string `json:"updatedAt"`
	}
	if err := json.Unmarshal([]byte(noop.body), &noopUpdated); err != nil {
		t.Fatalf("unmarshal noop settings: %v", err)
	}
	if noopUpdated.UpdatedAt != firstUpdated.UpdatedAt {
		t.Fatalf("expected no-op PATCH to preserve updatedAt %q, got %q", firstUpdated.UpdatedAt, noopUpdated.UpdatedAt)
	}
	auditAfterNoop := send(t, app, "GET", "/api/v1/admin/audit-logs?entityType=AI_POLICY&action=UPDATE_AI_MODEL_SETTING", "", admin)
	auditAfterNoop.want(t, 200, `"totalItems":1`)
}
