package geocoder

import (
	"context"
	"encoding/json"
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
	defaultBaseURL = "https://nominatim.openstreetmap.org"
	requestTimeout = 3 * time.Second
	maxBodyBytes   = 64 << 10
	maxCacheSize   = 512
	userAgent      = "KU-Spot/1.0 (+https://github.com/thg1rb/ku-spot)"
)

// Nominatim performs best-effort reverse geocoding via OpenStreetMap Nominatim.
type Nominatim struct {
	http    *http.Client
	baseURL string

	mu    sync.RWMutex
	cache map[string]string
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
		baseURL: clean,
		cache:   make(map[string]string),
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
	n.mu.RLock()
	if cached, ok := n.cache[key]; ok {
		n.mu.RUnlock()
		return cached, nil
	}
	n.mu.RUnlock()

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
	defer res.Body.Close()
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
	name := pickSpecificName(parsed)

	n.mu.Lock()
	if len(n.cache) >= maxCacheSize {
		clear(n.cache)
	}
	n.cache[key] = name
	n.mu.Unlock()
	return name, nil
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
