package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
)

func TestAnalyzeGatewayMapping(t *testing.T) {
	requests := make(chan ai.AnalyzeRequest, 1)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request ai.AnalyzeRequest
		if r.Method != http.MethodPost || r.URL.Path != "/v1/triage/analyze" || json.NewDecoder(r.Body).Decode(&request) != nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		requests <- request
		_, _ = io.WriteString(w, `{"request_id":"request","model":"model","classification":{"category_code":"power","alternatives":[{"category_code":"lighting"}]},"severity":{"level":"HIGH","factors":{"urgency":4}},"recommended_departments":[{"department_code":"services"}],"embedding":{"values":[0.25],"dimensions":1}}`)
	}))
	defer gateway.Close()
	adapter := reportAI{client: ai.NewClient(gateway.URL, "")}
	location := "Library"
	result, err := adapter.Analyze(t.Context(), reports.AnalyzeInput{
		Title: "Broken lamp", LocationName: &location,
		Categories:  []reports.TaxonomyCategory{{ID: "power", Name: "Power"}},
		Departments: []reports.TaxonomyDepartment{{ID: "services", Name: "Services"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	request := <-requests
	if request.Language != "th" || request.Item.Location.Name != location ||
		request.Taxonomy.Categories[0].Code != "power" || request.Taxonomy.Departments[0].Code != "services" {
		t.Fatalf("unexpected gateway request %+v", request)
	}
	if result.RequestID != "request" || result.Classification.AlternativeCodes[0] != "lighting" ||
		result.Severity.Level != "HIGH" || result.RecommendedDepartments[0].DepartmentCode != "services" ||
		result.Embedding.Dimensions != 1 {
		t.Fatalf("unexpected analysis %+v", result)
	}
}

func TestAnalyzeGatewayPartialAndUnavailable(t *testing.T) {
	for _, tt := range []struct {
		name    string
		status  int
		payload string
		timeout bool
	}{
		{name: "partial", status: 200, payload: `{"request_id":"partial"}`},
		{name: "unavailable", status: 503},
		{name: "deadline", timeout: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = io.WriteString(w, tt.payload)
			}))
			defer server.Close()
			ctx := t.Context()
			if tt.timeout {
				expired, cancel := context.WithDeadline(ctx, time.Now().Add(-time.Second))
				defer cancel()
				ctx = expired
			}
			out, err := (reportAI{client: ai.NewClient(server.URL, "")}).Analyze(ctx, reports.AnalyzeInput{})
			if tt.timeout && !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("want deadline error, got %v", err)
			}
			if tt.status == 503 && !errors.Is(err, ai.ErrUnavailable) {
				t.Fatalf("want gateway fallback error, got %v", err)
			}
			if tt.status == 200 && (err != nil || out.RequestID != "partial" || out.Classification != nil || out.Severity != nil || out.Embedding != nil || len(out.RecommendedDepartments) != 0) {
				t.Fatalf("partial result = %+v, %v", out, err)
			}
		})
	}
}

func TestReportAdapterGatewayResults(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body string
		switch r.URL.Path {
		case "/v1/triage/rephrase":
			body = `{"rephrased_title":"Better title","rephrased_description":"Better description"}`
		case "/v1/triage/embed-ticket":
			body = `{"blended_embedding":{"model":"embedding","text_version":"v1","dimensions":1,"values":[0.25]}}`
		case "/v1/triage/summarize-ticket", "/v1/triage/merge-tickets":
			body = `{"ticket_title":"New title","ticket_description":"New summary","model":"model","classification":{"category_code":"cat"},"recommended_departments":[{"department_code":"dept"}],"severity":{"level":"CRITICAL","risk_score":1.2,"factors":{"safety_risk":3,"operational_impact":0,"affected_scope":0,"urgency":0},"safety_override_triggered":true,"confidence":0.8}}`
		default:
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, body)
	}))
	defer server.Close()
	adapter := reportAI{client: ai.NewClient(server.URL, "")}
	ctx := t.Context()
	location, note := strings.Repeat("ก", 200), "Gate"
	rephrased, err := adapter.Rephrase(ctx, report.RephraseInput{LocationName: &location, LocationDetailNote: &note})
	if err != nil || rephrased.Title != "Better title" {
		t.Fatalf("rephrase = %+v, %v", rephrased, err)
	}
	embedded, err := adapter.EmbedTicket(ctx, tickets.TicketEmbeddingInput{}, .5, .5)
	if err != nil || embedded.Model != "embedding" {
		t.Fatalf("embedding = %+v, %v", embedded, err)
	}
	want := bootstrapSeverityDetails("CRITICAL")
	if got, err := adapter.SummarizeTicket(ctx, review.ReevaluationInput{}); err != nil || got.SeverityDetails != want {
		t.Fatalf("summarize severity details = %+v, %v", got.SeverityDetails, err)
	}
	if got, err := adapter.MergeTickets(ctx, review.MergePreviewInput{}); err != nil || got.SeverityDetails != want {
		t.Fatalf("merge severity details = %+v, %v", got.SeverityDetails, err)
	}
	if got, err := adapter.PreviewSplitTickets(ctx, review.SplitPreviewInput{}); err != nil || got.SeverityDetails != want {
		t.Fatalf("split severity details = %+v, %v", got.SeverityDetails, err)
	}
}

func TestReportAdapterInjectsActiveTriageModel(t *testing.T) {
	seen := map[string]int{}
	models := map[string]string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			Model string `json:"model"`
		}
		_ = json.NewDecoder(r.Body).Decode(&payload)
		seen[r.URL.Path]++
		models[r.URL.Path] = payload.Model
		switch r.URL.Path {
		case "/v1/triage/rephrase":
			_, _ = io.WriteString(w, `{"rephrased_title":"Better title","rephrased_description":"Better description"}`)
		case "/v1/triage/analyze":
			_, _ = io.WriteString(w, `{"request_id":"req-1"}`)
		case "/v1/triage/summarize-ticket", "/v1/triage/merge-tickets":
			_, _ = io.WriteString(w, `{"ticket_title":"New title","ticket_description":"New summary","model":"gemini-3.5-pro","severity":{"level":"LOW","risk_score":0,"factors":{"safety_risk":0,"operational_impact":0,"affected_scope":0,"urgency":0},"confidence":0.8}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	adapter := reportAI{
		client:      ai.NewClient(server.URL, ""),
		activeModel: func(context.Context) string { return "gemini-3.5-pro" },
	}
	ctx := t.Context()
	if _, err := adapter.Rephrase(ctx, report.RephraseInput{Title: "t", Description: "d"}); err != nil {
		t.Fatalf("rephrase err = %v", err)
	}
	if _, err := adapter.Analyze(ctx, reports.AnalyzeInput{}); err != nil {
		t.Fatalf("analyze err = %v", err)
	}
	if _, err := adapter.SummarizeTicket(ctx, review.ReevaluationInput{}); err != nil {
		t.Fatalf("summarize err = %v", err)
	}
	if _, err := adapter.MergeTickets(ctx, review.MergePreviewInput{}); err != nil {
		t.Fatalf("merge err = %v", err)
	}
	if _, err := adapter.PreviewSplitTickets(ctx, review.SplitPreviewInput{}); err != nil {
		t.Fatalf("split preview err = %v", err)
	}
	for _, path := range []string{"/v1/triage/rephrase", "/v1/triage/analyze", "/v1/triage/summarize-ticket", "/v1/triage/merge-tickets"} {
		if models[path] != "gemini-3.5-pro" {
			t.Fatalf("%s model = %q, want gemini-3.5-pro", path, models[path])
		}
	}
	if seen["/v1/triage/summarize-ticket"] != 2 {
		t.Fatalf("expected summarize-ticket called twice (SummarizeTicket + PreviewSplitTickets), got %d", seen["/v1/triage/summarize-ticket"])
	}
}
