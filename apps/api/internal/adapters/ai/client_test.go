package ai

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientRephraseAndCheck(t *testing.T) {
	var gotKey string
	var gotBody RephraseRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/healthz":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"status":"ok"}`))
		case "/v1/triage/rephrase":
			gotKey = r.Header.Get("X-API-Key")
			if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
				t.Errorf("decode request: %v", err)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"request_id": "req-1",
				"provider": "gemini",
				"model": "gemini-3.5-flash-lite",
				"latency_ms": 120,
				"rephrased_title": " ไฟทางเดินหน้าอาคารเรียนรวม 1 ดับ ",
				"rephrased_description": " พบไฟทางเดินหน้าอาคารเรียนรวม 1 ดับ 2 ดวงในช่วงค่ำ "
			}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	client := NewClient(server.URL, "secret-key")
	if err := client.Check(t.Context()); err != nil {
		t.Fatalf("Check failed: %v", err)
	}
	lat, lng := 13.85, 100.56
	result, err := client.Rephrase(t.Context(), RephraseRequest{
		Title:       "ไฟดับ",
		Description: "มืดมากหน้าตึก",
		Location:    &RephraseLocation{Name: "อาคารเรียนรวม 1", Latitude: &lat, Longitude: &lng},
	})
	if err != nil {
		t.Fatalf("Rephrase failed: %v", err)
	}
	if gotKey != "secret-key" || gotBody.Domain != "campus_facilities" || gotBody.Language != "th" || gotBody.Location == nil || gotBody.Location.Name != "อาคารเรียนรวม 1" || gotBody.Location.Latitude == nil || *gotBody.Location.Latitude != 13.85 {
		t.Fatalf("unexpected request: key=%q body=%+v", gotKey, gotBody)
	}
	if result.RephrasedTitle != "ไฟทางเดินหน้าอาคารเรียนรวม 1 ดับ" || result.RephrasedDescription != "พบไฟทางเดินหน้าอาคารเรียนรวม 1 ดับ 2 ดวงในช่วงค่ำ" {
		t.Fatalf("unexpected response: %+v", result)
	}
}

func TestClientRephraseFailures(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
	}{
		{"unauthorized", http.StatusUnauthorized, `{"error":{"code":"unauthorized_client"}}`},
		{"provider unavailable", http.StatusServiceUnavailable, `{"error":{"code":"provider_unavailable"}}`},
		{"invalid json", http.StatusOK, `{not-json`},
		{"empty output", http.StatusOK, `{"rephrased_title":" ","rephrased_description":"ok"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()

			client := NewClient(server.URL+"/healthz", "")
			_, err := client.Rephrase(context.Background(), RephraseRequest{Title: "T", Description: "D"})
			if !errors.Is(err, ErrUnavailable) {
				t.Fatalf("got %v, want ErrUnavailable", err)
			}
		})
	}
}

func TestClientAnalyze(t *testing.T) {
	var gotKey string
	var gotBody AnalyzeRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/triage/analyze" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		gotKey = r.Header.Get("X-API-Key")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"request_id": "req-analyze-1",
			"provider": "gemini",
			"model": "gemini-2.5-flash",
			"latency_ms": 640,
			"classification": {
				"category_code": "cat-1",
				"category_name": "ไฟฟ้าและแสงสว่าง",
				"confidence": 0.94,
				"alternatives": [{"category_code": "cat-2", "category_name": "ความปลอดภัย", "confidence": 0.61}],
				"reason": "พบกลิ่นไหม้จากตู้ไฟ"
			},
			"severity": {
				"level": "CRITICAL",
				"risk_score": 2.65,
				"factors": {"safety_risk": 3, "operational_impact": 2, "affected_scope": 2, "urgency": 3},
				"safety_override_triggered": true,
				"confidence": 0.91,
				"reason": "เสี่ยงไฟช็อตและอัคคีภัย"
			},
			"recommended_departments": [
				{"department_code": "dept-1", "department_name": "กองอาคาร", "confidence": 0.95, "reason": "ดูแลระบบไฟฟ้า"}
			],
			"keywords": ["ตู้ไฟ", "กลิ่นไหม้"],
			"embedding": {
				"model": "gemini-embedding-001",
				"dimensions": 3,
				"text_version": "v1",
				"values": [0.6, 0.8, 0.0]
			}
		}`))
	}))
	defer server.Close()

	client := NewClient(server.URL, "secret-key")
	lat, lng := 13.8476, 100.5696
	res, err := client.Analyze(t.Context(), AnalyzeRequest{
		Tasks: []string{"classify", "severity", "departments", "keywords", "embed"},
		Item: AnalyzeItemInput{
			Title:       "ตู้ไฟมีกลิ่นไหม้",
			Description: "หน้าลิฟต์ชั้น 2 ศร.3",
			Location:    &RephraseLocation{Name: "ศร.3", Latitude: &lat, Longitude: &lng},
			Images:      []AnalyzeImageInput{{MIMEType: "image/png", DataBase64: "iVBORw0KGgo="}},
		},
		Taxonomy: AnalyzeTaxonomyInput{
			Categories:  []CategoryOption{{Code: "cat-1", Name: "ไฟฟ้า", Description: "ระบบไฟ"}},
			Departments: []DepartmentOption{{Code: "dept-1", Name: "กองอาคาร", ResponsibilityScope: "ซ่อมบำรุง"}},
		},
	})
	if err != nil {
		t.Fatalf("Analyze failed: %v", err)
	}
	if gotKey != "secret-key" || gotBody.Domain != "campus_facilities" || gotBody.Language != "th" || len(gotBody.Item.Images) != 1 {
		t.Fatalf("unexpected request: key=%q body=%+v", gotKey, gotBody)
	}
	if res.RequestID != "req-analyze-1" || res.Classification == nil || res.Classification.CategoryCode != "cat-1" ||
		res.Severity == nil || res.Severity.Level != "CRITICAL" || !res.Severity.SafetyOverrideTriggered ||
		len(res.RecommendedDepartments) != 1 || len(res.Keywords) != 2 || res.Embedding == nil || len(res.Embedding.Values) != 3 {
		t.Fatalf("unexpected response: %+v", res)
	}
}

func TestClientAnalyzeFailures(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
	}{
		{"unauthorized", http.StatusUnauthorized, `{"error":{"code":"unauthorized_client"}}`},
		{"validation", http.StatusUnprocessableEntity, `{"error":{"code":"validation_error"}}`},
		{"unavailable", http.StatusServiceUnavailable, `{"error":{"code":"provider_unavailable"}}`},
		{"invalid json", http.StatusOK, `{bad`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()
			client := NewClient(server.URL, "")
			if _, err := client.Analyze(t.Context(), AnalyzeRequest{Tasks: []string{"severity"}, Item: AnalyzeItemInput{Title: "T", Description: "D"}}); !errors.Is(err, ErrUnavailable) {
				t.Fatalf("got %v, want ErrUnavailable", err)
			}
		})
	}
}

func TestClientEmbedTicket(t *testing.T) {
	var gotKey string
	var gotBody EmbedTicketRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/triage/embed-ticket" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		gotKey = r.Header.Get("X-API-Key")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"request_id": "req-embed-1",
			"provider": "gemini",
			"latency_ms": 95,
			"blended_embedding": {
				"model": "gemini-embedding-001",
				"dimensions": 3,
				"text_version": "v1",
				"values": [0.6, 0.8, 0.0]
			}
		}`))
	}))
	defer server.Close()

	client := NewClient(server.URL, "secret-key")
	loc := "ศร.3"
	cat := "ไฟฟ้าและแสงสว่าง"
	res, err := client.EmbedTicket(t.Context(), EmbedTicketRequest{
		Title:               "ตู้ไฟชำรุด ศร.3",
		Description:         "มีกลิ่นไหม้และสายไฟหลวม",
		LocationName:        &loc,
		CategoryName:        &cat,
		ReportEmbeddings:    [][]float64{{0.6, 0.8, 0.0}},
		ReportEmbeddingMeta: &EmbeddingIdentity{Model: "gemini-embedding-001", Dimensions: 3, TextVersion: "v1"},
		SummaryWeight:       0.6,
		ReportsWeight:       0.4,
	})
	if err != nil {
		t.Fatalf("EmbedTicket failed: %v", err)
	}
	if gotKey != "secret-key" || gotBody.Domain != "campus_facilities" || len(gotBody.ReportEmbeddings) != 1 || gotBody.SummaryWeight != 0.6 {
		t.Fatalf("unexpected request: key=%q body=%+v", gotKey, gotBody)
	}
	if res.BlendedEmbedding.Dimensions != 3 || len(res.BlendedEmbedding.Values) != 3 {
		t.Fatalf("unexpected response: %+v", res)
	}
}

func TestClientSummarizeTicket(t *testing.T) {
	var gotKey string
	var gotBody SummarizeTicketRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/triage/summarize-ticket" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		gotKey = r.Header.Get("X-API-Key")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"request_id": "req-sum-1",
			"provider": "gemini",
			"model": "gemini-2.5-flash",
			"latency_ms": 120,
			"ticket_title": "ไฟทางเดินดับและสายไฟเปลือย หน้าอาคาร 1",
			"ticket_description": "รวมรายงานไฟดับและพบสายไฟชำรุดเพิ่มเติม",
			"classification": null,
			"severity": {
				"level": "CRITICAL",
				"risk_score": 2.6,
				"factors": {"safety_risk": 3, "operational_impact": 2, "affected_scope": 2, "urgency": 3},
				"safety_override_triggered": true,
				"confidence": 0.92,
				"reason": "พบสายไฟเปลือยเสี่ยงอันตรายต่อผู้สัญจร"
			},
			"recommended_departments": [
				{"department_code": "dept-1", "department_name": "ซ่อมบำรุง", "confidence": 0.9, "reason": "ดูแลระบบไฟฟ้า"}
			],
			"keywords": ["ไฟดับ", "สายไฟ"]
		}`))
	}))
	defer server.Close()

	client := NewClient(server.URL, "secret-key")
	sev := "HIGH"
	res, err := client.SummarizeTicket(t.Context(), SummarizeTicketRequest{
		CurrentTicket: &CurrentTicketInput{Title: "ไฟดับ", Description: "ไฟดับ", Severity: &sev, DepartmentCodes: []string{"dept-1"}},
		Reports:       []TicketReportSource{{Title: "สายไฟเปลือย", Description: "เห็นสายไฟหลุด"}},
		Departments:   []DepartmentOption{{Code: "dept-1", Name: "ซ่อมบำรุง", ResponsibilityScope: "ไฟฟ้า"}},
	})
	if err != nil {
		t.Fatalf("SummarizeTicket failed: %v", err)
	}
	if gotKey != "secret-key" || gotBody.Domain != "campus_facilities" || gotBody.Language != "th" || len(gotBody.Reports) != 1 {
		t.Fatalf("unexpected request: key=%q body=%+v", gotKey, gotBody)
	}
	if res.Severity.Level != "CRITICAL" || len(res.RecommendedDepartments) != 1 || res.Model != "gemini-2.5-flash" {
		t.Fatalf("unexpected response: %+v", res)
	}
}

func TestClientMergeTickets(t *testing.T) {
	var gotKey string
	var gotBody MergeTicketsRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/triage/merge-tickets" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		gotKey = r.Header.Get("X-API-Key")
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			t.Errorf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"request_id": "req-merge-1",
			"provider": "gemini",
			"model": "gemini-2.5-flash",
			"latency_ms": 145,
			"ticket_title": "ท่อน้ำแตกและน้ำท่วมขังหน้าอาคาร 1",
			"ticket_description": "รวมรายละเอียดท่อประปาแตกและน้ำท่วมขังบริเวณทางเดินหน้าอาคาร 1",
			"classification": {
				"category_code": "cat-1",
				"category_name": "ระบบประปา",
				"confidence": 0.93,
				"alternatives": [],
				"reason": "เกี่ยวกับท่อน้ำแตก"
			},
			"severity": {
				"level": "HIGH",
				"risk_score": 2.1,
				"factors": {"safety_risk": 2, "operational_impact": 2, "affected_scope": 2, "urgency": 3},
				"safety_override_triggered": false,
				"confidence": 0.9,
				"reason": "น้ำขังกระทบทางสัญจร"
			},
			"recommended_departments": [
				{"department_code": "dept-1", "department_name": "ซ่อมบำรุง", "confidence": 0.94, "reason": "ดูแลระบบประปา"}
			],
			"keywords": ["ท่อน้ำแตก", "น้ำท่วมขัง"]
		}`))
	}))
	defer server.Close()

	client := NewClient(server.URL, "secret-key")
	sev := "MEDIUM"
	res, err := client.MergeTickets(t.Context(), MergeTicketsRequest{
		TargetTicket: MergeTicketSource{Title: "ท่อน้ำแตก", Description: "น้ำรั่วหน้าอาคาร 1", Severity: &sev, DepartmentCodes: []string{"dept-1"}},
		SourceTicket: MergeTicketSource{Title: "น้ำท่วมทางเดิน", Description: "น้ำขังหน้าอาคาร 1", Severity: &sev, DepartmentCodes: []string{"dept-2"}},
		Categories:   []CategoryOption{{Code: "cat-1", Name: "ระบบประปา", Description: "ท่อน้ำ"}},
		Departments:  []DepartmentOption{{Code: "dept-1", Name: "ซ่อมบำรุง", ResponsibilityScope: "ประปา"}},
	})
	if err != nil {
		t.Fatalf("MergeTickets failed: %v", err)
	}
	if gotKey != "secret-key" || gotBody.Domain != "campus_facilities" || gotBody.Language != "th" ||
		len(gotBody.Categories) != 1 || len(gotBody.Departments) != 1 {
		t.Fatalf("unexpected request: key=%q body=%+v", gotKey, gotBody)
	}
	if res.Classification == nil || res.Classification.CategoryCode != "cat-1" ||
		res.Severity.Level != "HIGH" || len(res.RecommendedDepartments) != 1 || len(res.Keywords) != 2 {
		t.Fatalf("unexpected response: %+v", res)
	}
}

func TestPreviewSplitTicketsUsesAdvisorySynthesis(t *testing.T) {
	for _, tc := range []struct {
		name, confidence string
		want             float64
	}{
		{name: "absent"},
		{name: "zero", confidence: `,"confidence":0`},
		{name: "nonzero", confidence: `,"confidence":0.81`, want: 0.81},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v1/triage/summarize-ticket" {
					t.Errorf("unexpected gateway request: %s %s", r.Method, r.URL.Path)
				}
				var input SummarizeTicketRequest
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
					t.Errorf("decode synthesis input: %v", err)
				}
				if input.IncludeEmbedding || len(input.Reports) != 2 || len(input.Categories) != 1 || len(input.Departments) != 1 ||
					input.CurrentTicket != nil || r.Header.Get("X-API-Key") != "test-key" {
					t.Errorf("unexpected synthesis input: %+v", input)
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"ticket_title":" Lamp ","ticket_description":" Repair lamps ","severity":{"level":"LOW","reason":"Low risk"` +
					tc.confidence + `},"classification":{"category_code":"lighting"},"keywords":["lamp"]}`))
			}))
			defer server.Close()

			res, got, err := NewClient(server.URL, "test-key").PreviewSplitTickets(t.Context(), SummarizeTicketRequest{
				Reports: []TicketReportSource{{Title: "Lamp 1"}, {Title: "Lamp 2"}}, IncludeEmbedding: true,
				Categories: []CategoryOption{{Code: "lighting"}}, Departments: []DepartmentOption{{Code: "operations"}},
			})
			if err != nil || res.TicketTitle != "Lamp" || res.TicketDescription != "Repair lamps" ||
				res.Severity.Level != "LOW" || res.Severity.Reason != "Low risk" ||
				res.Classification == nil || res.Classification.CategoryCode != "lighting" {
				t.Fatalf("unexpected synthesis response: %+v, %v", res, err)
			}
			if res.Severity.Confidence != tc.want || (tc.confidence == "" && got != nil) ||
				(tc.confidence != "" && (got == nil || *got != tc.want)) {
				t.Fatalf("unexpected confidence: optional=%v, response=%v", got, res.Severity.Confidence)
			}
		})
	}
}

func TestPreviewSplitTicketsRejectsBlankOutput(t *testing.T) {
	for _, tc := range []struct{ name, body string }{
		{name: "title", body: `{"ticket_title":" ","ticket_description":"Repair lamps"}`},
		{name: "description", body: `{"ticket_title":"Lamp","ticket_description":" "}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()
			_, _, err := NewClient(server.URL, "test-key").PreviewSplitTickets(t.Context(), SummarizeTicketRequest{})
			if !errors.Is(err, ErrUnavailable) {
				t.Fatalf("expected unavailable, got %v", err)
			}
		})
	}
}
