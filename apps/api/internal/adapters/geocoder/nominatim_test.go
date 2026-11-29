package geocoder

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestNominatimReverseLookup(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/reverse" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("User-Agent") == "" {
			t.Error("missing User-Agent header")
		}
		lat := r.URL.Query().Get("lat")
		w.Header().Set("Content-Type", "application/json")
		switch lat {
		case "13.852500":
			_, _ = w.Write([]byte(`{"category":"amenity","name":"คณะวนศาสตร์","address":{"amenity":"คณะวนศาสตร์","university":"มหาวิทยาลัยเกษตรศาสตร์"}}`))
		case "13.849000":
			_, _ = w.Write([]byte(`{"category":"highway","name":"ถนนงามวงศ์วาน","address":{"road":"ถนนงามวงศ์วาน","university":"มหาวิทยาลัยเกษตรศาสตร์"}}`))
		case "13.840000":
			_, _ = w.Write([]byte(`{"category":"amenity","name":"มหาวิทยาลัยเกษตรศาสตร์","address":{"university":"มหาวิทยาลัยเกษตรศาสตร์","city_district":"เขตจตุจักร"}}`))
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer server.Close()

	client := NewNominatim(server.URL)

	// Specific faculty name + cache hit on second call
	got, err := client.ReverseLookup(t.Context(), 13.8525, 100.5718)
	if err != nil || got != "คณะวนศาสตร์" {
		t.Fatalf("got %q, err=%v", got, err)
	}
	got2, err := client.ReverseLookup(t.Context(), 13.8525, 100.5718)
	if err != nil || got2 != "คณะวนศาสตร์" || hits.Load() != 1 {
		t.Fatalf("expected cached result (hits=%d), got %q err=%v", hits.Load(), got2, err)
	}

	// Road/highway matches are ignored so broad roads like ถนนงามวงศ์วาน are not returned
	got, err = client.ReverseLookup(t.Context(), 13.8490, 100.5700)
	if err != nil || got != "" {
		t.Fatalf("highway/road should return empty, got %q err=%v", got, err)
	}

	// Only broad names -> empty string (no vague campus fallback)
	got, err = client.ReverseLookup(t.Context(), 13.8400, 100.5600)
	if err != nil || got != "" {
		t.Fatalf("broad-only should return empty, got %q err=%v", got, err)
	}

	// Upstream failure -> error returned cleanly
	if _, err := client.ReverseLookup(t.Context(), 13.8410, 100.5610); err == nil {
		t.Fatal("expected error on 503")
	}
}
