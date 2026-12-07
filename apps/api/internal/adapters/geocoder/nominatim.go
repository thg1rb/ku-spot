package geocoder

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	defaultBaseURL     = "https://nominatim.openstreetmap.org"
	requestTimeout     = 1800 * time.Millisecond
	minRequestInterval = time.Second
	maxRateWait        = 1200 * time.Millisecond
	cacheTTL           = 24 * time.Hour
	maxBodyBytes       = 64 << 10
	maxCacheSize       = 512
	userAgent          = "KU-Spot/1.0 (+https://github.com/thg1rb/ku-spot)"
)

var ErrRateLimited = errors.New("nominatim global rate limit exceeded")

type cacheEntry struct {
	name      string
	expiresAt time.Time
}

type inflightCall struct {
	done chan struct{}
	name string
	err  error
}

// Nominatim performs best-effort reverse geocoding via OpenStreetMap Nominatim with
// singleflight deduplication, bounded TTL caching, and global <= 1 req/s pacing.
type Nominatim struct {
	http         *http.Client
	baseURL      string
	timeout      time.Duration
	ttl          time.Duration
	maxCacheSize int
	minInterval  time.Duration
	maxWait      time.Duration
	now          func() time.Time

	mu       sync.Mutex
	cache    map[string]cacheEntry
	inflight map[string]*inflightCall

	rateMu      sync.Mutex
	nextAllowed time.Time
}

func NewNominatim(baseURL string) *Nominatim {
	clean := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if clean == "" {
		clean = defaultBaseURL
	}
	return &Nominatim{
		http: &http.Client{
			Timeout:       requestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		baseURL:      clean,
		timeout:      requestTimeout,
		ttl:          cacheTTL,
		maxCacheSize: maxCacheSize,
		minInterval:  minRequestInterval,
		maxWait:      maxRateWait,
		now:          time.Now,
		cache:        make(map[string]cacheEntry),
		inflight:     make(map[string]*inflightCall),
	}
}

type nominatimResponse struct {
	Category string            `json:"category"`
	Name     string            `json:"name"`
	Address  map[string]string `json:"address"`
}

// ReverseLookup returns a specific Thai place or building name for the given coordinates,
// or an empty string if only roads or broad campus/district/city names are available.
func (n *Nominatim) ReverseLookup(ctx context.Context, lat, lng float64) (string, error) {
	key := fmt.Sprintf("%.4f,%.4f", lat, lng)
	now := n.now()

	n.mu.Lock()
	if entry, ok := n.cache[key]; ok {
		if now.Before(entry.expiresAt) {
			n.mu.Unlock()
			return entry.name, nil
		}
		delete(n.cache, key)
	}
	if existing, ok := n.inflight[key]; ok {
		n.mu.Unlock()
		select {
		case <-existing.done:
			return existing.name, existing.err
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	call := &inflightCall{done: make(chan struct{})}
	n.inflight[key] = call
	n.mu.Unlock()

	fetchCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), n.timeout)
	name, err := n.fetch(fetchCtx, lat, lng)
	cancel()

	n.mu.Lock()
	if err == nil {
		n.putCacheLocked(key, name, n.now())
	}
	call.name, call.err = name, err
	delete(n.inflight, key)
	close(call.done)
	n.mu.Unlock()

	if err != nil {
		return "", err
	}
	return name, nil
}

func (n *Nominatim) putCacheLocked(key, name string, now time.Time) {
	if len(n.cache) >= n.maxCacheSize {
		for k, entry := range n.cache {
			if !now.Before(entry.expiresAt) {
				delete(n.cache, k)
			}
		}
	}
	if len(n.cache) >= n.maxCacheSize {
		var oldestKey string
		var oldestExp time.Time
		first := true
		for k, entry := range n.cache {
			if first || entry.expiresAt.Before(oldestExp) {
				oldestKey = k
				oldestExp = entry.expiresAt
				first = false
			}
		}
		if !first {
			delete(n.cache, oldestKey)
		}
	}
	n.cache[key] = cacheEntry{name: name, expiresAt: now.Add(n.ttl)}
}

func (n *Nominatim) waitRateSlot(ctx context.Context) error {
	if n.minInterval <= 0 {
		return nil
	}
	n.rateMu.Lock()
	now := n.now()
	var wait time.Duration
	if now.Before(n.nextAllowed) {
		wait = n.nextAllowed.Sub(now)
		if wait > n.maxWait {
			n.rateMu.Unlock()
			return ErrRateLimited
		}
		n.nextAllowed = n.nextAllowed.Add(n.minInterval)
	} else {
		n.nextAllowed = now.Add(n.minInterval)
	}
	n.rateMu.Unlock()

	if wait <= 0 {
		return nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (n *Nominatim) fetch(ctx context.Context, lat, lng float64) (string, error) {
	if err := n.waitRateSlot(ctx); err != nil {
		return "", err
	}
	endpoint, err := url.Parse(n.baseURL + "/reverse")
	if err != nil {
		return "", err
	}
	q := endpoint.Query()
	q.Set("format", "jsonv2")
	q.Set("lat", fmt.Sprintf("%.6f", lat))
	q.Set("lon", fmt.Sprintf("%.6f", lng))
	q.Set("zoom", "18")
	q.Set("addressdetails", "1")
	q.Set("accept-language", "th")
	endpoint.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Accept-Language", "th,en;q=0.5")

	res, err := n.http.Do(req)
	if err != nil {
		return "", err
	}
	// Closing a response only releases resources here.
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("nominatim status %d", res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, maxBodyBytes+1))
	if err != nil {
		return "", err
	}
	if len(body) > maxBodyBytes {
		return "", fmt.Errorf("nominatim response too large")
	}

	var parsed nominatimResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "", err
	}
	return pickSpecificName(parsed), nil
}

func pickSpecificName(res nominatimResponse) string {
	var candidates []string
	switch strings.ToLower(strings.TrimSpace(res.Category)) {
	case "highway", "boundary", "place":
		// Skip roads and administrative boundaries; prefer actual buildings/POIs instead.
	default:
		candidates = append(candidates, res.Name)
	}
	for _, field := range []string{
		"amenity",
		"building",
		"faculty",
		"department",
		"leisure",
		"office",
		"shop",
		"tourism",
		"man_made",
		"historic",
	} {
		if value, ok := res.Address[field]; ok {
			candidates = append(candidates, value)
		}
	}
	for _, raw := range candidates {
		name := strings.TrimSpace(raw)
		if name == "" || isTooBroad(name) {
			continue
		}
		if utf8.RuneCountInString(name) > 160 {
			name = string([]rune(name)[:160])
		}
		return name
	}
	return ""
}

func isTooBroad(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	for _, broad := range []string{
		"มหาวิทยาลัยเกษตรศาสตร์",
		"มหาวิทยาลัยเกษตรศาสตร์ บางเขน",
		"วิทยาเขตบางเขน",
		"kasetsart university",
		"bangkhen",
		"ลาดยาว",
		"เสนานิคม",
		"เขตจตุจักร",
		"จตุจักร",
		"chatuchak",
		"กรุงเทพมหานคร",
		"bangkok",
		"ประเทศไทย",
		"thailand",
	} {
		if lower == broad {
			return true
		}
	}
	return false
}
