package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	healthTimeout  = 2 * time.Second
	triageTimeout  = 20 * time.Second
	maxResponseLen = 1 << 20
)

var ErrUnavailable = errors.New("AI gateway unavailable")

type RephraseLocation struct {
	Name      string   `json:"name,omitempty"`
	Latitude  *float64 `json:"latitude,omitempty"`
	Longitude *float64 `json:"longitude,omitempty"`
}

type RephraseRequest struct {
	Domain      string            `json:"domain"`
	Language    string            `json:"language"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	Location    *RephraseLocation `json:"location,omitempty"`
}

type RephraseResponse struct {
	RequestID            string `json:"request_id"`
	Provider             string `json:"provider"`
	Model                string `json:"model"`
	LatencyMS            int    `json:"latency_ms"`
	RephrasedTitle       string `json:"rephrased_title"`
	RephrasedDescription string `json:"rephrased_description"`
}

type Client struct {
	healthHTTP     *http.Client
	triageHTTP     *http.Client
	healthEndpoint string
	baseURL        string
	apiKey         string
}

func NewClient(baseURL, apiKey string) *Client {
	cleanBase := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	healthEndpoint := cleanBase + "/healthz"
	if strings.HasSuffix(cleanBase, "/healthz") {
		healthEndpoint = cleanBase
		cleanBase = strings.TrimSuffix(cleanBase, "/healthz")
	}
	noRedirect := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Client{
		healthHTTP:     &http.Client{Timeout: healthTimeout, CheckRedirect: noRedirect},
		triageHTTP:     &http.Client{Timeout: triageTimeout, CheckRedirect: noRedirect},
		healthEndpoint: healthEndpoint,
		baseURL:        cleanBase,
		apiKey:         strings.TrimSpace(apiKey),
	}
}

func (c *Client) Check(ctx context.Context) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.healthEndpoint, nil)
	if err != nil {
		return err
	}
	response, err := c.healthHTTP.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected AI health status %d", response.StatusCode)
	}
	return nil
}

func (c *Client) Rephrase(ctx context.Context, input RephraseRequest) (RephraseResponse, error) {
	if c.baseURL == "" {
		return RephraseResponse{}, fmt.Errorf("%w: base URL not configured", ErrUnavailable)
	}
	if input.Domain == "" {
		input.Domain = "campus_facilities"
	}
	if input.Language == "" {
		input.Language = "th"
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return RephraseResponse{}, fmt.Errorf("%w: marshal rephrase request: %v", ErrUnavailable, err)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/v1/triage/rephrase", bytes.NewReader(payload))
	if err != nil {
		return RephraseResponse{}, fmt.Errorf("%w: build rephrase request: %v", ErrUnavailable, err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json")
	if c.apiKey != "" {
		request.Header.Set("X-API-Key", c.apiKey)
	}
	response, err := c.triageHTTP.Do(request)
	if err != nil {
		return RephraseResponse{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maxResponseLen+1))
	if err != nil {
		return RephraseResponse{}, fmt.Errorf("%w: read response: %v", ErrUnavailable, err)
	}
	if len(body) > maxResponseLen {
		return RephraseResponse{}, fmt.Errorf("%w: response exceeds limit", ErrUnavailable)
	}
	if response.StatusCode != http.StatusOK {
		return RephraseResponse{}, fmt.Errorf("%w: upstream status %d", ErrUnavailable, response.StatusCode)
	}
	var out RephraseResponse
	if err := json.Unmarshal(body, &out); err != nil {
		return RephraseResponse{}, fmt.Errorf("%w: decode response: %v", ErrUnavailable, err)
	}
	out.RephrasedTitle = strings.TrimSpace(out.RephrasedTitle)
	out.RephrasedDescription = strings.TrimSpace(out.RephrasedDescription)
	if out.RephrasedTitle == "" || out.RephrasedDescription == "" {
		return RephraseResponse{}, fmt.Errorf("%w: empty rephrased output", ErrUnavailable)
	}
	return out, nil
}
