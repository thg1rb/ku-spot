package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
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
	Departments []DepartmentOption `json:"departments,omitempty"`
	CampusName  string             `json:"campus_name,omitempty"`
	Domain      string             `json:"domain"`
	Language    string             `json:"language"`
	Model       string             `json:"model,omitempty"`
	Title       string             `json:"title"`
	Description string             `json:"description"`
	Location    *RephraseLocation  `json:"location,omitempty"`
}

type RephraseResponse struct {
	RequestID            string `json:"request_id"`
	Provider             string `json:"provider"`
	Model                string `json:"model"`
	LatencyMS            int    `json:"latency_ms"`
	RephrasedTitle       string `json:"rephrased_title"`
	RephrasedDescription string `json:"rephrased_description"`
}

type AnalyzeImageInput struct {
	MIMEType   string `json:"mime_type"`
	DataBase64 string `json:"data_base64"`
}

type AnalyzeItemInput struct {
	Title       string              `json:"title"`
	Description string              `json:"description"`
	Location    *RephraseLocation   `json:"location,omitempty"`
	Images      []AnalyzeImageInput `json:"images,omitempty"`
}

type CategoryOption struct {
	Code        string `json:"code"`
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
}

type DepartmentOption struct {
	Code                string `json:"code"`
	Name                string `json:"name"`
	ResponsibilityScope string `json:"responsibility_scope"`
}

type SeverityWeightsInput struct {
	SafetyRisk        float64 `json:"safety_risk"`
	OperationalImpact float64 `json:"operational_impact"`
	AffectedScope     float64 `json:"affected_scope"`
	Urgency           float64 `json:"urgency"`
}

type SeverityThresholdsInput struct {
	Medium   float64 `json:"medium"`
	High     float64 `json:"high"`
	Critical float64 `json:"critical"`
}

type FactorScoreGuideInput struct {
	Score0 string `json:"0,omitempty"`
	Score1 string `json:"1,omitempty"`
	Score2 string `json:"2,omitempty"`
	Score3 string `json:"3,omitempty"`
}

type SeverityFactorGuideInput struct {
	SafetyRisk        *FactorScoreGuideInput `json:"safety_risk,omitempty"`
	OperationalImpact *FactorScoreGuideInput `json:"operational_impact,omitempty"`
	AffectedScope     *FactorScoreGuideInput `json:"affected_scope,omitempty"`
	Urgency           *FactorScoreGuideInput `json:"urgency,omitempty"`
}

type AnalyzeTaxonomyInput struct {
	Categories                []CategoryOption          `json:"categories,omitempty"`
	Departments               []DepartmentOption        `json:"departments,omitempty"`
	DepartmentMinConfidence   *float64                  `json:"department_min_confidence,omitempty"`
	MaxRecommendedDepartments *int                      `json:"max_recommended_departments,omitempty"`
	SeverityWeights           *SeverityWeightsInput     `json:"severity_weights,omitempty"`
	SeverityThresholds        *SeverityThresholdsInput  `json:"severity_thresholds,omitempty"`
	SafetyOverride            *bool                     `json:"safety_override,omitempty"`
	SeverityFactorGuide       *SeverityFactorGuideInput `json:"severity_factor_guide,omitempty"`
}

type AnalyzeRequest struct {
	CampusName string               `json:"campus_name,omitempty"`
	Domain     string               `json:"domain"`
	Language   string               `json:"language"`
	Model      string               `json:"model,omitempty"`
	Tasks      []string             `json:"tasks"`
	Item       AnalyzeItemInput     `json:"item"`
	Taxonomy   AnalyzeTaxonomyInput `json:"taxonomy"`
}

type AlternativeCategory struct {
	CategoryCode string  `json:"category_code"`
	CategoryName string  `json:"category_name"`
	Confidence   float64 `json:"confidence"`
}

type ClassificationResult struct {
	CategoryCode string                `json:"category_code"`
	CategoryName string                `json:"category_name"`
	Confidence   float64               `json:"confidence"`
	Alternatives []AlternativeCategory `json:"alternatives"`
	Reason       string                `json:"reason"`
}

type SeverityFactorsResult struct {
	SafetyRisk        int `json:"safety_risk"`
	OperationalImpact int `json:"operational_impact"`
	AffectedScope     int `json:"affected_scope"`
	Urgency           int `json:"urgency"`
}

type SeverityResult struct {
	Level                   string                `json:"level"`
	RiskScore               float64               `json:"risk_score"`
	Factors                 SeverityFactorsResult `json:"factors"`
	SafetyOverrideTriggered bool                  `json:"safety_override_triggered"`
	Confidence              float64               `json:"confidence"`
	Reason                  string                `json:"reason"`
}

type DepartmentRecommendation struct {
	DepartmentCode string  `json:"department_code"`
	DepartmentName string  `json:"department_name"`
	Confidence     float64 `json:"confidence"`
	Reason         string  `json:"reason"`
}

type EmbeddingResult struct {
	Model       string    `json:"model"`
	Dimensions  int       `json:"dimensions"`
	TextVersion string    `json:"text_version"`
	Values      []float64 `json:"values"`
}

type EmbeddingIdentity struct {
	Model       string `json:"model"`
	Dimensions  int    `json:"dimensions"`
	TextVersion string `json:"text_version"`
}

type EmbedTicketRequest struct {
	Domain              string             `json:"domain"`
	Title               string             `json:"title"`
	Description         string             `json:"description"`
	LocationName        *string            `json:"location_name,omitempty"`
	CategoryName        *string            `json:"category_name,omitempty"`
	ReportEmbeddings    [][]float64        `json:"report_embeddings,omitempty"`
	ReportEmbeddingMeta *EmbeddingIdentity `json:"report_embedding_meta,omitempty"`
	SummaryWeight       float64            `json:"summary_weight,omitempty"`
	ReportsWeight       float64            `json:"reports_weight,omitempty"`
}

type EmbedTicketResponse struct {
	RequestID        string          `json:"request_id"`
	Provider         string          `json:"provider"`
	LatencyMS        int             `json:"latency_ms"`
	BlendedEmbedding EmbeddingResult `json:"blended_embedding"`
}

type AnalyzeResponse struct {
	RequestID              string                     `json:"request_id"`
	Provider               string                     `json:"provider"`
	Model                  string                     `json:"model"`
	LatencyMS              int                        `json:"latency_ms"`
	Classification         *ClassificationResult      `json:"classification"`
	Severity               *SeverityResult            `json:"severity"`
	RecommendedDepartments []DepartmentRecommendation `json:"recommended_departments"`
	Keywords               []string                   `json:"keywords"`
	Embedding              *EmbeddingResult           `json:"embedding"`
}

type TicketReportSource struct {
	ReportID         *string `json:"report_id,omitempty"`
	Title            string  `json:"title"`
	Description      string  `json:"description"`
	LocationName     *string `json:"location_name,omitempty"`
	ObservedSeverity *string `json:"observed_severity,omitempty"`
}

type CurrentTicketInput struct {
	Title           string   `json:"title"`
	Description     string   `json:"description"`
	Severity        *string  `json:"severity,omitempty"`
	DepartmentCodes []string `json:"department_codes,omitempty"`
}

type SummarizeTicketRequest struct {
	CampusName                string                    `json:"campus_name,omitempty"`
	Domain                    string                    `json:"domain"`
	Language                  string                    `json:"language"`
	Model                     string                    `json:"model,omitempty"`
	LocationName              *string                   `json:"location_name,omitempty"`
	CategoryName              *string                   `json:"category_name,omitempty"`
	CurrentTicket             *CurrentTicketInput       `json:"current_ticket,omitempty"`
	Reports                   []TicketReportSource      `json:"reports"`
	Departments               []DepartmentOption        `json:"departments,omitempty"`
	Categories                []CategoryOption          `json:"categories,omitempty"`
	DepartmentMinConfidence   *float64                  `json:"department_min_confidence,omitempty"`
	MaxRecommendedDepartments *int                      `json:"max_recommended_departments,omitempty"`
	SeverityWeights           *SeverityWeightsInput     `json:"severity_weights,omitempty"`
	SeverityThresholds        *SeverityThresholdsInput  `json:"severity_thresholds,omitempty"`
	SafetyOverride            *bool                     `json:"safety_override,omitempty"`
	SeverityFactorGuide       *SeverityFactorGuideInput `json:"severity_factor_guide,omitempty"`
	IncludeEmbedding          bool                      `json:"include_embedding"`
}

type SummarizeTicketResponse struct {
	RequestID              string                     `json:"request_id"`
	Provider               string                     `json:"provider"`
	Model                  string                     `json:"model"`
	LatencyMS              int                        `json:"latency_ms"`
	TicketTitle            string                     `json:"ticket_title"`
	TicketDescription      string                     `json:"ticket_description"`
	Classification         *ClassificationResult      `json:"classification"`
	Severity               SeverityResult             `json:"severity"`
	RecommendedDepartments []DepartmentRecommendation `json:"recommended_departments"`
	Keywords               []string                   `json:"keywords"`
}

type MergeTicketSource struct {
	TicketID        *string  `json:"ticket_id,omitempty"`
	Title           string   `json:"title"`
	Description     string   `json:"description"`
	LocationName    *string  `json:"location_name,omitempty"`
	CategoryName    *string  `json:"category_name,omitempty"`
	Severity        *string  `json:"severity,omitempty"`
	DepartmentCodes []string `json:"department_codes,omitempty"`
}

type MergeTicketsRequest struct {
	CampusName                string                    `json:"campus_name,omitempty"`
	Domain                    string                    `json:"domain"`
	Language                  string                    `json:"language"`
	Model                     string                    `json:"model,omitempty"`
	TargetTicket              MergeTicketSource         `json:"target_ticket"`
	SourceTicket              MergeTicketSource         `json:"source_ticket"`
	Categories                []CategoryOption          `json:"categories,omitempty"`
	Departments               []DepartmentOption        `json:"departments,omitempty"`
	DepartmentMinConfidence   *float64                  `json:"department_min_confidence,omitempty"`
	MaxRecommendedDepartments *int                      `json:"max_recommended_departments,omitempty"`
	SeverityWeights           *SeverityWeightsInput     `json:"severity_weights,omitempty"`
	SeverityThresholds        *SeverityThresholdsInput  `json:"severity_thresholds,omitempty"`
	SafetyOverride            *bool                     `json:"safety_override,omitempty"`
	SeverityFactorGuide       *SeverityFactorGuideInput `json:"severity_factor_guide,omitempty"`
}

type MergeTicketsResponse = SummarizeTicketResponse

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
	// Closing a response only releases resources here.
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected AI health status %d", response.StatusCode)
	}
	return nil
}

func (c *Client) postJSON(ctx context.Context, path string, input any, out any) error {
	if c.baseURL == "" {
		return fmt.Errorf("%w: base URL not configured", ErrUnavailable)
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return fmt.Errorf("%w: marshal %s request: %w", ErrUnavailable, path, err)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+path, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("%w: build %s request: %w", ErrUnavailable, path, err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json")
	if c.apiKey != "" {
		request.Header.Set("X-API-Key", c.apiKey)
	}
	response, err := c.triageHTTP.Do(request)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	// Closing a response only releases resources here.
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(response.Body, maxResponseLen+1))
	if err != nil {
		return fmt.Errorf("%w: read response: %w", ErrUnavailable, err)
	}
	if len(body) > maxResponseLen {
		return fmt.Errorf("%w: response exceeds limit", ErrUnavailable)
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: upstream status %d", ErrUnavailable, response.StatusCode)
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("%w: decode response: %w", ErrUnavailable, err)
	}
	return nil
}

func (c *Client) Rephrase(ctx context.Context, input RephraseRequest) (RephraseResponse, error) {
	if input.Domain == "" {
		input.Domain = "campus_facilities"
	}
	if input.Language == "" {
		input.Language = "th"
	}
	var out RephraseResponse
	if err := c.postJSON(ctx, "/v1/triage/rephrase", input, &out); err != nil {
		return RephraseResponse{}, err
	}
	out.RephrasedTitle = strings.TrimSpace(out.RephrasedTitle)
	out.RephrasedDescription = strings.TrimSpace(out.RephrasedDescription)
	if out.RephrasedTitle == "" || out.RephrasedDescription == "" {
		return RephraseResponse{}, fmt.Errorf("%w: empty rephrased output", ErrUnavailable)
	}
	return out, nil
}

func (c *Client) Analyze(ctx context.Context, input AnalyzeRequest) (AnalyzeResponse, error) {
	if input.Domain == "" {
		input.Domain = "campus_facilities"
	}
	if input.Language == "" {
		input.Language = "th"
	}
	var out AnalyzeResponse
	if err := c.postJSON(ctx, "/v1/triage/analyze", input, &out); err != nil {
		return AnalyzeResponse{}, err
	}
	return out, nil
}

func (c *Client) EmbedTicket(ctx context.Context, input EmbedTicketRequest) (EmbedTicketResponse, error) {
	if input.Domain == "" {
		input.Domain = "campus_facilities"
	}
	var out EmbedTicketResponse
	if err := c.postJSON(ctx, "/v1/triage/embed-ticket", input, &out); err != nil {
		return EmbedTicketResponse{}, err
	}
	emb := out.BlendedEmbedding
	model := strings.TrimSpace(emb.Model)
	textVersion := strings.TrimSpace(emb.TextVersion)
	if model == "" || textVersion == "" || emb.Dimensions <= 0 || emb.Dimensions > 32767 || len(emb.Values) != emb.Dimensions {
		return EmbedTicketResponse{}, fmt.Errorf("%w: invalid blended embedding", ErrUnavailable)
	}
	for _, v := range emb.Values {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return EmbedTicketResponse{}, fmt.Errorf("%w: non-finite blended embedding value", ErrUnavailable)
		}
	}
	out.BlendedEmbedding.Model = model
	out.BlendedEmbedding.TextVersion = textVersion
	return out, nil
}

func (c *Client) SummarizeTicket(ctx context.Context, input SummarizeTicketRequest) (SummarizeTicketResponse, error) {
	if input.Domain == "" {
		input.Domain = "campus_facilities"
	}
	if input.Language == "" {
		input.Language = "th"
	}
	return c.postTicketSynthesis(ctx, "/v1/triage/summarize-ticket", input)
}

// PreviewSplitTickets synthesizes advisory fields without generating an embedding.
func (c *Client) PreviewSplitTickets(ctx context.Context, input SummarizeTicketRequest) (SummarizeTicketResponse, *float64, error) {
	input.IncludeEmbedding = false
	input.Domain = "campus_facilities"
	input.Language = "th"
	var out struct {
		SummarizeTicketResponse
		Severity struct {
			SeverityResult
			Confidence *float64 `json:"confidence"`
		} `json:"severity"`
	}
	if err := c.postJSON(ctx, "/v1/triage/summarize-ticket", input, &out); err != nil {
		return SummarizeTicketResponse{}, nil, err
	}
	out.SummarizeTicketResponse.Severity = out.Severity.SeverityResult
	if out.Severity.Confidence != nil {
		out.SummarizeTicketResponse.Severity.Confidence = *out.Severity.Confidence
	}
	response, err := normalizeTicketSynthesis(out.SummarizeTicketResponse, "/v1/triage/summarize-ticket")
	if err != nil {
		return SummarizeTicketResponse{}, nil, err
	}
	return response, out.Severity.Confidence, nil
}

func (c *Client) MergeTickets(ctx context.Context, input MergeTicketsRequest) (MergeTicketsResponse, error) {
	if input.Domain == "" {
		input.Domain = "campus_facilities"
	}
	if input.Language == "" {
		input.Language = "th"
	}
	return c.postTicketSynthesis(ctx, "/v1/triage/merge-tickets", input)
}

func (c *Client) postTicketSynthesis(ctx context.Context, path string, input any) (SummarizeTicketResponse, error) {
	var out SummarizeTicketResponse
	if err := c.postJSON(ctx, path, input, &out); err != nil {
		return SummarizeTicketResponse{}, err
	}
	return normalizeTicketSynthesis(out, path)
}

func normalizeTicketSynthesis(out SummarizeTicketResponse, path string) (SummarizeTicketResponse, error) {
	out.TicketTitle = strings.TrimSpace(out.TicketTitle)
	out.TicketDescription = strings.TrimSpace(out.TicketDescription)
	if out.TicketTitle == "" || out.TicketDescription == "" {
		return SummarizeTicketResponse{}, fmt.Errorf("%w: empty %s output", ErrUnavailable, path)
	}
	return out, nil
}
