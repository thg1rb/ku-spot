package application

import (
	"context"
	"encoding/base64"
	"log/slog"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const (
	maxInlineImageBytes    = 15 * 1024 * 1024
	maxTaxonomyItems       = 50
	maxCategoryNameRunes   = 120
	maxCategoryDescRunes   = 400
	maxDepartmentNameRunes = 120
	maxDepartmentScope     = 600
	maxAnalyzeDescRunes    = 4000
	maxEmbeddingDimensions = 32767
)

type AnalysisRepository interface {
	CreatePending(ctx context.Context, run domain.AIAnalysisRun) error
	MarkOutdated(ctx context.Context, reportID string) error
	Complete(ctx context.Context, run domain.AIAnalysisRun) (bool, error)
	Fail(ctx context.Context, runID, errMsg string, updatedAt time.Time) (bool, error)
	FailStalePending(ctx context.Context, cutoff time.Time, errMsg string, updatedAt time.Time) (int64, error)
	LatestByReportIDs(ctx context.Context, reportIDs []string, includeEmbedding bool) (map[string]domain.AIAnalysisRun, error)
}

type TaxonomyCategory struct {
	ID          string
	Name        string
	Description string
}

type TaxonomyDepartment struct {
	CampusID            string
	ID                  string
	Name                string
	ResponsibilityScope string
}

type TaxonomyLookup interface {
	ActiveCategories(ctx context.Context) ([]TaxonomyCategory, error)
	ActiveDepartments(ctx context.Context) ([]TaxonomyDepartment, error)
}

type RawReportImage struct {
	MIMEType string
	Data     []byte
}

type ImageReader interface {
	ReadByReportID(ctx context.Context, reportID string, maxTotalBytes int) ([]RawReportImage, error)
}

type AnalyzeImage struct {
	MIMEType   string
	DataBase64 string
}

type AnalyzeInput struct {
	CampusName   string
	Title        string
	Description  string
	LocationName *string
	Lat, Lng     *float64
	Images       []AnalyzeImage
	Tasks        []string
	Categories   []TaxonomyCategory
	Departments  []TaxonomyDepartment
}

type AnalyzeClassification struct {
	CategoryCode     string
	Confidence       float64
	AlternativeCodes []string
	Reason           string
}

type AnalyzeSeverity struct {
	Level                   string
	RiskScore               float64
	SafetyRisk              int
	OperationalImpact       int
	AffectedScope           int
	Urgency                 int
	SafetyOverrideTriggered bool
	Confidence              float64
	Reason                  string
}

type AnalyzeDepartment struct {
	DepartmentCode string
	Confidence     float64
	Reason         string
}

type AnalyzeOutput struct {
	RequestID              string
	Provider               string
	Model                  string
	LatencyMS              int
	Classification         *AnalyzeClassification
	Severity               *AnalyzeSeverity
	RecommendedDepartments []AnalyzeDepartment
	Keywords               []string
	Embedding              *domain.Embedding
}

type Analyzer interface {
	Analyze(ctx context.Context, input AnalyzeInput) (AnalyzeOutput, error)
}

type TriageRunner struct {
	analyses  AnalysisRepository
	analyzer  Analyzer
	taxonomy  TaxonomyLookup
	locations LocationLookup
	geocoder  ReverseGeocoder
	images    ImageReader
	audit     AuditRecorder
	now       func() time.Time
}

func NewTriageRunner(
	analyses AnalysisRepository,
	analyzer Analyzer,
	taxonomy TaxonomyLookup,
	locations LocationLookup,
	geocoder ReverseGeocoder,
	images ImageReader,
	recorder AuditRecorder,
	now func() time.Time,
) *TriageRunner {
	return &TriageRunner{
		analyses:  analyses,
		analyzer:  analyzer,
		taxonomy:  taxonomy,
		locations: locations,
		geocoder:  geocoder,
		images:    images,
		audit:     recorder,
		now:       now,
	}
}

func (r *TriageRunner) AnalyzeRun(ctx context.Context, report domain.Report, runID string) {
	if r.analyses == nil || runID == "" {
		return
	}
	if r.analyzer == nil {
		r.fail(ctx, report, runID, "AI analysis service is not configured")
		return
	}

	var categories []TaxonomyCategory
	var departments []TaxonomyDepartment
	if r.taxonomy != nil {
		var err error
		if categories, err = r.taxonomy.ActiveCategories(ctx); err != nil {
			slog.Warn("load active categories for AI triage", "report_id", report.ID, "error", apperror.Diagnostic(err))
			r.fail(ctx, report, runID, "Failed to load active categories for AI triage")
			return
		}
		if departments, err = r.taxonomy.ActiveDepartments(ctx); err != nil {
			slog.Warn("load active departments for AI triage", "report_id", report.ID, "error", apperror.Diagnostic(err))
			r.fail(ctx, report, runID, "Failed to load active departments for AI triage")
			return
		}
	}

	departments = slices.DeleteFunc(slices.Clone(departments), func(dept TaxonomyDepartment) bool {
		return report.CampusID != "" && report.CampusID != dept.CampusID
	})
	tasks := make([]string, 0, 5)
	if len(categories) > 0 {
		tasks = append(tasks, "classify")
	}
	tasks = append(tasks, "severity")
	if len(departments) > 0 {
		tasks = append(tasks, "departments")
	}
	tasks = append(tasks, "keywords", "embed")

	encodedImages := r.encodeReportImages(ctx, report.ID)

	locationName := resolveLocationContext(ctx, report.Location.Name, report.Location.DetailNote, report.Location.Lat, report.Location.Lng, r.locations, r.geocoder, report.CampusID, report.CampusName)
	description := truncateRunes(report.Description, maxAnalyzeDescRunes)

	// Normalize and bound taxonomy options to match apps/ai Pydantic validation limits.
	normalizedCats, validCategories := normalizeCategories(categories)
	normalizedDepts, validDepartments := normalizeDepartments(departments)

	output, err := r.analyzer.Analyze(ctx, AnalyzeInput{
		CampusName:   report.CampusName,
		Title:        report.Title,
		Description:  description,
		LocationName: locationName,
		Lat:          report.Location.Lat,
		Lng:          report.Location.Lng,
		Images:       encodedImages,
		Tasks:        tasks,
		Categories:   normalizedCats,
		Departments:  normalizedDepts,
	})
	if err != nil {
		slog.Warn("AI report analysis failed", "report_id", report.ID, "run_id", runID, "error", apperror.Diagnostic(err))
		r.fail(ctx, report, runID, "AI triage gateway unavailable or timed out")
		return
	}

	now := r.now().UTC()
	completed := buildCompletedRun(runID, report, output, validCategories, validDepartments, now)
	saveCtx, cancelSave := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancelSave()
	updated, err := r.analyses.Complete(saveCtx, completed)
	if err != nil {
		slog.Error("persist completed AI analysis run", "report_id", report.ID, "run_id", runID, "error", apperror.Diagnostic(err))
		r.fail(ctx, report, runID, "Failed to persist AI analysis results")
		return
	}
	if !updated {
		return
	}
	r.recordAudit(saveCtx, runID, "ANALYZE_COMPLETED", map[string]any{
		"reportId":      report.ID,
		"reportVersion": report.Version,
		"modelVersion":  completed.ModelVersion,
		"severity":      completed.SuggestedSeverity,
	})
}

func (r *TriageRunner) encodeReportImages(ctx context.Context, reportID string) []AnalyzeImage {
	var encodedImages []AnalyzeImage
	if r.images != nil {
		rawImages, err := r.images.ReadByReportID(ctx, reportID, maxInlineImageBytes)
		if err != nil {
			slog.Warn("load report images for AI triage", "report_id", reportID, "error", apperror.Diagnostic(err))
		} else {
			encodedImages = make([]AnalyzeImage, 0, len(rawImages))
			for _, img := range rawImages {
				if len(img.Data) == 0 {
					continue
				}
				encodedImages = append(encodedImages, AnalyzeImage{
					MIMEType:   img.MIMEType,
					DataBase64: base64.StdEncoding.EncodeToString(img.Data),
				})
			}
		}
	}
	return encodedImages
}

func buildCompletedRun(
	runID string,
	report domain.Report,
	output AnalyzeOutput,
	validCategories map[string]struct{},
	validDepartments map[string]struct{},
	now time.Time,
) domain.AIAnalysisRun {
	run := domain.AIAnalysisRun{
		ID:                     runID,
		ReportID:               report.ID,
		ReportVersion:          report.Version,
		Status:                 domain.AICompleted,
		RecommendedDepartments: []domain.RecommendedDepartment{},
		Keywords:               []string{},
		SimilarCandidates:      []domain.SimilarCandidate{},
		RequestID:              domain.TrimOptional(output.RequestID),
		ModelVersion:           formatModelVersion(output.Provider, output.Model),
		UpdatedAt:              now,
	}
	if output.LatencyMS >= 0 {
		latency := output.LatencyMS
		run.LatencyMS = &latency
	}
	applyTriageCategory(&run, output, validCategories)
	applyTriageSeverity(&run, output)
	applyTriageDepartments(&run, output, validDepartments)
	applyTriageKeywords(&run, output.Keywords)
	if output.Embedding != nil {
		run.Embedding = sanitizeEmbedding(output.Embedding)
		if run.Embedding == nil {
			slog.Warn("drop invalid AI embedding", "report_id", report.ID, "run_id", runID, "dimensions", output.Embedding.Dimensions, "values_len", len(output.Embedding.Values))
		}
	}
	return run
}

func applyTriageCategory(run *domain.AIAnalysisRun, output AnalyzeOutput, validCategories map[string]struct{}) {
	if output.Classification != nil {
		code := strings.TrimSpace(output.Classification.CategoryCode)
		if _, ok := validCategories[code]; ok {
			run.SuggestedCategoryID = &code
			conf := domain.PercentConfidence(output.Classification.Confidence)
			run.CategoryConfidence = &conf
			run.CategoryReason = domain.TrimOptional(output.Classification.Reason)
			run.AlternativeCategoryID = triageAlternativeCategory(run, output.Classification.AlternativeCodes, validCategories)
		} else if code != "" {
			slog.Warn("drop unrecognized AI category", "report_id", run.ReportID, "run_id", run.ID, "category_code", code)
		}
	}
}

func applyTriageSeverity(run *domain.AIAnalysisRun, output AnalyzeOutput) {
	if output.Severity != nil {
		level := strings.ToUpper(strings.TrimSpace(output.Severity.Level))
		if domain.ValidSeverity(level) {
			run.SuggestedSeverity = &level
			run.SeverityRationale = domain.TrimOptional(output.Severity.Reason)
			run.SeverityDetails = &domain.SeverityDetails{
				RiskScore: clampFloat(output.Severity.RiskScore, 0, 3),
				Factors: domain.SeverityFactors{
					SafetyRisk:        clampInt(output.Severity.SafetyRisk, 0, 3),
					OperationalImpact: clampInt(output.Severity.OperationalImpact, 0, 3),
					AffectedScope:     clampInt(output.Severity.AffectedScope, 0, 3),
					Urgency:           clampInt(output.Severity.Urgency, 0, 3),
				},
				SafetyOverrideTriggered: output.Severity.SafetyOverrideTriggered,
				Confidence:              clampFloat(output.Severity.Confidence, 0, 1),
			}
		} else if level != "" {
			slog.Warn("drop unrecognized AI severity", "report_id", run.ReportID, "run_id", run.ID, "severity", level)
		}
	}
}

func applyTriageDepartments(run *domain.AIAnalysisRun, output AnalyzeOutput, validDepartments map[string]struct{}) {
	seenDepts := make(map[string]struct{}, len(output.RecommendedDepartments))
	for _, rec := range output.RecommendedDepartments {
		code := strings.TrimSpace(rec.DepartmentCode)
		if _, ok := validDepartments[code]; !ok {
			if code != "" {
				slog.Warn("drop unrecognized AI department", "report_id", run.ReportID, "run_id", run.ID, "department_code", code)
			}
			continue
		}
		if _, dup := seenDepts[code]; dup {
			continue
		}
		seenDepts[code] = struct{}{}
		run.RecommendedDepartments = append(run.RecommendedDepartments, domain.RecommendedDepartment{
			DepartmentID: code,
			Confidence:   clampFloat(rec.Confidence, 0, 1),
			Reason:       strings.TrimSpace(rec.Reason),
		})
	}
}

func applyTriageKeywords(run *domain.AIAnalysisRun, keywords []string) {
	seenKW := make(map[string]struct{}, len(keywords))
	for _, kw := range keywords {
		kw = strings.TrimSpace(kw)
		if kw == "" {
			continue
		}
		lower := strings.ToLower(kw)
		if _, dup := seenKW[lower]; dup {
			continue
		}
		seenKW[lower] = struct{}{}
		run.Keywords = append(run.Keywords, kw)
	}
}

func normalizeCategories(categories []TaxonomyCategory) ([]TaxonomyCategory, map[string]struct{}) {
	limit := min(len(categories), maxTaxonomyItems)
	out := make([]TaxonomyCategory, 0, limit)
	valid := make(map[string]struct{}, limit)
	for _, cat := range categories[:limit] {
		valid[cat.ID] = struct{}{}
		out = append(out, TaxonomyCategory{
			ID:          cat.ID,
			Name:        truncateRunes(cat.Name, maxCategoryNameRunes),
			Description: truncateRunes(cat.Description, maxCategoryDescRunes),
		})
	}
	return out, valid
}

func normalizeDepartments(departments []TaxonomyDepartment) ([]TaxonomyDepartment, map[string]struct{}) {
	limit := min(len(departments), maxTaxonomyItems)
	out := make([]TaxonomyDepartment, 0, limit)
	valid := make(map[string]struct{}, limit)
	for _, dept := range departments[:limit] {
		valid[dept.ID] = struct{}{}
		name := truncateRunes(dept.Name, maxDepartmentNameRunes)
		scope := truncateRunes(dept.ResponsibilityScope, maxDepartmentScope)
		if scope == "" {
			scope = name
		}
		out = append(out, TaxonomyDepartment{
			ID:                  dept.ID,
			Name:                name,
			ResponsibilityScope: scope,
		})
	}
	return out, valid
}

func truncateRunes(value string, limit int) string {
	clean := strings.TrimSpace(value)
	if limit <= 0 || utf8.RuneCountInString(clean) <= limit {
		return clean
	}
	return strings.TrimSpace(string([]rune(clean)[:limit]))
}

func clampFloat(value, minVal, maxVal float64) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < minVal {
		return minVal
	}
	if value > maxVal {
		return maxVal
	}
	return value
}

func clampInt(value, minVal, maxVal int) int {
	if value < minVal {
		return minVal
	}
	if value > maxVal {
		return maxVal
	}
	return value
}

func sanitizeEmbedding(emb *domain.Embedding) *domain.Embedding {
	if emb == nil {
		return nil
	}
	model := strings.TrimSpace(emb.Model)
	textVersion := strings.TrimSpace(emb.TextVersion)
	if model == "" || textVersion == "" || emb.Dimensions <= 0 || emb.Dimensions > maxEmbeddingDimensions || len(emb.Values) != emb.Dimensions {
		return nil
	}
	for _, v := range emb.Values {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return nil
		}
	}
	return &domain.Embedding{
		Model:       model,
		Dimensions:  emb.Dimensions,
		TextVersion: textVersion,
		Values:      emb.Values,
	}
}

func formatModelVersion(provider, model string) *string {
	p := strings.TrimSpace(provider)
	m := strings.TrimSpace(model)
	switch {
	case p != "" && m != "":
		v := p + "/" + m
		return &v
	case m != "":
		return &m
	case p != "":
		return &p
	default:
		return nil
	}
}

func (r *TriageRunner) fail(ctx context.Context, report domain.Report, runID, message string) {
	failCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	updated, err := r.analyses.Fail(failCtx, runID, message, r.now().UTC())
	if err != nil {
		slog.Error("persist failed AI analysis run", "report_id", report.ID, "run_id", runID, "error", apperror.Diagnostic(err))
		return
	}
	if !updated {
		return
	}
	r.recordAudit(failCtx, runID, "ANALYZE_FAILED", map[string]any{
		"reportId":      report.ID,
		"reportVersion": report.Version,
		"errorMessage":  message,
	})
}

func (r *TriageRunner) recordAudit(ctx context.Context, runID, action string, details map[string]any) {
	if r.audit == nil {
		return
	}
	if err := r.audit.Record(ctx, audit.Entry{
		EntityType: "AI_RUN",
		EntityID:   runID,
		Action:     action,
		ActorType:  "AI_SERVICE",
		Details:    details,
	}); err != nil {
		slog.Warn("record AI run audit log", "run_id", runID, "action", action, "error", apperror.Diagnostic(err))
	}
}

func resolveLocationContext(
	ctx context.Context,
	origName, origDetail *string,
	lat, lng *float64,
	locations LocationLookup,
	geocoder ReverseGeocoder,
	campusID, campusName string,
) *string {
	if lat == nil || lng == nil {
		return originalPinLocation(origName, origDetail)
	}
	var points []domain.CampusPoint
	if locations != nil {
		var err error
		points, err = locations.ActiveLocations(ctx)
		if err != nil {
			slog.Warn("load active locations for AI context", "error", apperror.Diagnostic(err))
		}
	}
	points = slices.DeleteFunc(slices.Clone(points), func(point domain.CampusPoint) bool { return campusID != "" && campusID != point.CampusID })
	nearest, dist, found := domain.NearestCampusLocation(*lat, *lng, points)
	var nearestPtr *domain.CampusPoint
	if found {
		nearestPtr = &nearest
	}
	reverseName := reverseLocationName(ctx, geocoder, *lat, *lng, found, dist)
	resolved := domain.FormatPinLocation(nearestPtr, dist, origDetail, reverseName)
	hasResolvedPlace := (found && dist <= domain.NearbyLocationRadiusMeters) || strings.TrimSpace(reverseName) != ""
	if !hasResolvedPlace {
		if name := originalPinLocation(origName, origDetail); name != nil {
			resolved = *name
		} else if campusName != "" {
			resolved = campusName
		} else if validOriginalLocation(origName) {
			resolved = ""
		}
	}
	if resolved == "" {
		return nil
	}
	return &resolved
}

func originalPinLocation(name, detail *string) *string {
	if !validOriginalLocation(name) {
		return nil
	}
	combined := domain.FormatPinLocation(nil, 0, detail, strings.TrimSpace(*name))
	if combined == "" {
		return nil
	}
	return &combined
}

func validOriginalLocation(name *string) bool {
	if name == nil {
		return false
	}
	fallback := strings.TrimSpace(*name)
	return fallback != "" && !isPlaceholderLocation(fallback)
}

func reverseLocationName(ctx context.Context, geocoder ReverseGeocoder, lat, lng float64, found bool, dist float64) string {
	var reverseName string
	if geocoder != nil && (!found || dist > domain.ExactLocationRadiusMeters) {
		name, err := geocoder.ReverseLookup(ctx, lat, lng)
		if err != nil {
			slog.Warn("reverse geocode pin for AI context", "error", apperror.Diagnostic(err))
		} else {
			reverseName = name
		}
	}
	return reverseName
}

func triageAlternativeCategory(run *domain.AIAnalysisRun, alternatives []string, validCategories map[string]struct{}) *string {
	for _, alt := range alternatives {
		alt = strings.TrimSpace(alt)
		if alt == "" || alt == *run.SuggestedCategoryID {
			continue
		}
		if _, ok := validCategories[alt]; ok {
			return &alt
		}
		slog.Warn("drop unrecognized AI alternative category", "report_id", run.ReportID, "run_id", run.ID, "category_code", alt)
	}
	return nil
}
