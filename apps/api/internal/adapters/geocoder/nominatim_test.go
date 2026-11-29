package geocoder

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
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
	client.minInterval = 0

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

func TestNominatimSingleflightDeduplication(t *testing.T) {
	var hits atomic.Int32
	gate := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		<-gate
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"category":"amenity","name":"คณะวนศาสตร์"}`))
	}))
	defer server.Close()

	client := NewNominatim(server.URL)
	client.minInterval = 0

	const callers = 8
	var wg sync.WaitGroup
	results := make([]string, callers)
	errs := make([]error, callers)
	for i := range callers {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			results[idx], errs[idx] = client.ReverseLookup(t.Context(), 13.8525, 100.5718)
		}(i)
	}
	time.Sleep(40 * time.Millisecond)
	close(gate)
	wg.Wait()

	if hits.Load() != 1 {
		t.Fatalf("expected 1 upstream request via singleflight, got %d", hits.Load())
	}
	for i := range callers {
		if errs[i] != nil || results[i] != "คณะวนศาสตร์" {
			t.Fatalf("caller %d: got %q err=%v", i, results[i], errs[i])
		}
	}
}

func TestNominatimGlobalRateLimit(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"category":"building","name":"อาคารทดสอบ"}`))
	}))
	defer server.Close()

	client := NewNominatim(server.URL)
	client.minInterval = 80 * time.Millisecond
	client.maxWait = 90 * time.Millisecond

	start := time.Now()
	if got, err := client.ReverseLookup(t.Context(), 13.8501, 100.5701); err != nil || got != "อาคารทดสอบ" {
		t.Fatalf("first call failed: %q err=%v", got, err)
	}
	// Second distinct key waits for the pacing interval and succeeds.
	if got, err := client.ReverseLookup(t.Context(), 13.8502, 100.5702); err != nil || got != "อาคารทดสอบ" {
		t.Fatalf("second call failed: %q err=%v", got, err)
	}
	if elapsed := time.Since(start); elapsed < 70*time.Millisecond {
		t.Fatalf("expected global pacing >= 70ms, elapsed %v", elapsed)
	}

	// Burst exceeding maxWait fails fast with ErrRateLimited without hitting upstream.
	client.minInterval = time.Second
	client.maxWait = 20 * time.Millisecond
	client.nextAllowed = time.Now().Add(500 * time.Millisecond)
	before := hits.Load()
	if _, err := client.ReverseLookup(t.Context(), 13.8503, 100.5703); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("expected ErrRateLimited, got %v", err)
	}
	if hits.Load() != before {
		t.Fatalf("expected no upstream hit when rate-limited")
	}
}

func TestNominatimCacheTTLAndEviction(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"category":"building","name":"อาคาร ` + r.URL.Query().Get("lat") + `"}`))
	}))
	defer server.Close()

	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	client := NewNominatim(server.URL)
	client.minInterval = 0
	client.ttl = time.Hour
	client.maxCacheSize = 2
	client.now = func() time.Time { return now }

	if _, err := client.ReverseLookup(t.Context(), 13.8511, 100.5701); err != nil {
		t.Fatal(err)
	}
	now = now.Add(10 * time.Minute)
	if _, err := client.ReverseLookup(t.Context(), 13.8512, 100.5702); err != nil {
		t.Fatal(err)
	}
	// Inserting a 3rd entry evicts only the oldest entry (13.8511), keeping 13.8512 cached.
	now = now.Add(10 * time.Minute)
	if _, err := client.ReverseLookup(t.Context(), 13.8513, 100.5703); err != nil {
		t.Fatal(err)
	}
	before := hits.Load()
	if _, err := client.ReverseLookup(t.Context(), 13.8512, 100.5702); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != before {
		t.Fatalf("expected second entry to remain cached after single-entry eviction")
	}

	// Advancing past TTL expires the cached entry and re-fetches.
	now = now.Add(2 * time.Hour)
	if _, err := client.ReverseLookup(t.Context(), 13.8512, 100.5702); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != before+1 {
		t.Fatalf("expected cache expiration after TTL")
	}
}
