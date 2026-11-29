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
