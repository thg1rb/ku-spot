package application

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type failingLocationLookup struct{}

func (failingLocationLookup) IsActiveLocation(context.Context, string) (bool, error) {
	return false, errors.New("db unavailable")
}

func (failingLocationLookup) ActiveLocations(context.Context) ([]domain.CampusPoint, error) {
	return nil, errors.New("db unavailable")
}

type captureRephraser struct {
	last domain.RephraseInput
}

func (c *captureRephraser) Rephrase(_ context.Context, input domain.RephraseInput) (domain.RephraseResult, error) {
	c.last = input
	return domain.RephraseResult{Title: "หัวข้อใหม่", Description: "รายละเอียดใหม่"}, nil
}

func TestRephraseReportPreservesNonPlaceholderLocationOnFallback(t *testing.T) {
	rephraser := &captureRephraser{}
	service := New(nil, nil, nil, failingLocationLookup{}, nil, nil, nil, rephraser, nil, func() time.Time {
		return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	})
	actor := identity.User{ID: "user-1", IsActive: true, Roles: []identity.Role{identity.Reporter}}
	lat, lng := 13.8525, 100.5718

	// Real building name sent by client is preserved when DB lookup fails and geocoder is absent.
	building := "อาคารศูนย์เรียนรวม 3 (ศร.3)"
	detail := "ชั้น 2 หน้าลิฟต์"
	if _, err := service.RephraseReport(t.Context(), actor, domain.RephraseInput{
		Title:              "ไฟดับ",
		Description:        "ไฟหน้าลิฟต์ดับ",
		LocationName:       &building,
		LocationDetailNote: &detail,
		Lat:                &lat,
		Lng:                &lng,
	}); err != nil {
		t.Fatal(err)
	}
	if rephraser.last.LocationName == nil || *rephraser.last.LocationName != "อาคารศูนย์เรียนรวม 3 (ศร.3) - ชั้น 2 หน้าลิฟต์" {
		t.Fatalf("expected non-placeholder fallback with detail note, got %v", rephraser.last.LocationName)
	}

	// Generic placeholder name is not passed through as a real place name.
	placeholder := "จุดที่ปักหมุดในวิทยาเขตบางเขน"
	if _, err := service.RephraseReport(t.Context(), actor, domain.RephraseInput{
		Title:        "ไฟดับ",
		Description:  "ไฟหน้าลิฟต์ดับ",
		LocationName: &placeholder,
		Lat:          &lat,
		Lng:          &lng,
	}); err != nil {
		t.Fatal(err)
	}
	if rephraser.last.LocationName != nil {
		t.Fatalf("expected placeholder location to be cleared to nil, got %q", *rephraser.last.LocationName)
	}
}

type stubAnalysisRepo struct {
	mu          sync.Mutex
	completed   []domain.AIAnalysisRun
	completeErr error
	failedID    string
	failedMsg   string
}

func (r *stubAnalysisRepo) CreatePending(context.Context, domain.AIAnalysisRun) error { return nil }
func (r *stubAnalysisRepo) MarkOutdated(context.Context, string) error                { return nil }
func (r *stubAnalysisRepo) Complete(_ context.Context, run domain.AIAnalysisRun) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.completeErr != nil {
		return r.completeErr
	}
	r.completed = append(r.completed, run)
	return nil
}
func (r *stubAnalysisRepo) Fail(_ context.Context, runID, errMsg string, _ time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.failedID = runID
	r.failedMsg = errMsg
	return nil
}
func (r *stubAnalysisRepo) LatestByReportIDs(context.Context, []string) (map[string]domain.AIAnalysisRun, error) {
	return map[string]domain.AIAnalysisRun{}, nil
}
func (r *stubAnalysisRepo) Insert(context.Context, domain.Report) error { return nil }
func (r *stubAnalysisRepo) Find(context.Context, string, bool) (domain.Report, error) {
	return domain.Report{}, nil
}
func (r *stubAnalysisRepo) Update(context.Context, domain.Report) error { return nil }
func (r *stubAnalysisRepo) List(context.Context, string, Filter, pagination.Query) ([]domain.Report, int64, error) {
	return nil, 0, nil
}
func (r *stubAnalysisRepo) Counts(context.Context, string) (domain.ReportCounts, error) {
	return domain.ReportCounts{}, nil
}
func (r *stubAnalysisRepo) LockExpired(context.Context, time.Time, int) ([]ExpiredReport, error) {
	return nil, nil
}
func (r *stubAnalysisRepo) Delete(context.Context, []string) error { return nil }

type stubTaxonomy struct {
	categories  []TaxonomyCategory
	departments []TaxonomyDepartment
}

func (s stubTaxonomy) ActiveCategories(context.Context) ([]TaxonomyCategory, error) {
	return s.categories, nil
}
func (s stubTaxonomy) ActiveDepartments(context.Context) ([]TaxonomyDepartment, error) {
	return s.departments, nil
}

type stubImageReader struct {
	images []RawReportImage
}

func (s stubImageReader) ReadByReportID(context.Context, string, int) ([]RawReportImage, error) {
	return s.images, nil
}

type stubAnalyzer struct {
	out       AnalyzeOutput
	err       error
	lastInput AnalyzeInput
}

func (s *stubAnalyzer) Analyze(_ context.Context, input AnalyzeInput) (AnalyzeOutput, error) {
	s.lastInput = input
	return s.out, s.err
}

type stubAuditRecorder struct {
	entries []audit.Entry
}

func (s *stubAuditRecorder) Record(_ context.Context, entry audit.Entry) error {
	s.entries = append(s.entries, entry)
	return nil
}

func TestTriageRunnerFiltersUnknownCodesAndPersistsResults(t *testing.T) {
	repo := &stubAnalysisRepo{}
	auditor := &stubAuditRecorder{}
	analyzer := &stubAnalyzer{
		out: AnalyzeOutput{
			RequestID: "req-1",
			Provider:  "gemini",
			Model:     "gemini-2.5-flash",
			LatencyMS: 320,
			Classification: &AnalyzeClassification{
				CategoryCode:     "cat-1",
				Confidence:       0.946,
				AlternativeCodes: []string{"unknown-cat", "cat-2"},
				Reason:           "ไฟช็อต",
			},
			Severity: &AnalyzeSeverity{
				Level:                   "CRITICAL",
				RiskScore:               2.8,
				SafetyRisk:              3,
				OperationalImpact:       3,
				AffectedScope:           2,
				Urgency:                 3,
				SafetyOverrideTriggered: true,
				Confidence:              0.92,
				Reason:                  "อันตรายจากไฟฟ้า",
			},
			RecommendedDepartments: []AnalyzeDepartment{
				{DepartmentCode: "dept-1", Confidence: 0.9, Reason: "ไฟฟ้า"},
				{DepartmentCode: "unknown-dept", Confidence: 0.8, Reason: "ควรโดนกรองออก"},
				{DepartmentCode: "dept-1", Confidence: 0.7, Reason: "ซ้ำ"},
			},
			Keywords: []string{" ไฟช็อต ", "ไฟช็อต", ""},
			Embedding: &domain.Embedding{
				Model:       "gemini-embedding-001",
				Dimensions:  2,
				TextVersion: "v1",
				Values:      []float64{0.6, 0.8},
			},
		},
	}
	runner := NewTriageRunner(
		repo,
		analyzer,
		stubTaxonomy{
			categories:  []TaxonomyCategory{{ID: "cat-1", Name: "ไฟฟ้า"}, {ID: "cat-2", Name: "ความปลอดภัย"}},
			departments: []TaxonomyDepartment{{ID: "dept-1", Name: "กองอาคาร", ResponsibilityScope: ""}},
		},
		nil,
		nil,
		stubImageReader{images: []RawReportImage{{MIMEType: "image/png", Data: []byte{0x89, 'P', 'N', 'G'}}}},
		auditor,
		func() time.Time { return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC) },
	)

	runner.AnalyzeRun(t.Context(), domain.Report{
		ID:          "report-1",
		Version:     1,
		Title:       "ตู้ไฟช็อต",
		Description: "มีประกายไฟ",
	}, "run-1")

	if len(analyzer.lastInput.Images) != 1 || analyzer.lastInput.Departments[0].ResponsibilityScope != "กองอาคาร" {
		t.Fatalf("expected encoded image and fallback scope, got %+v", analyzer.lastInput)
	}
	if len(repo.completed) != 1 {
		t.Fatalf("expected 1 completed run, got %d", len(repo.completed))
	}
	got := repo.completed[0]
	if got.ID != "run-1" || got.Status != domain.AICompleted ||
		got.SuggestedCategoryID == nil || *got.SuggestedCategoryID != "cat-1" ||
		got.CategoryConfidence == nil || *got.CategoryConfidence != 95 ||
		got.AlternativeCategoryID == nil || *got.AlternativeCategoryID != "cat-2" ||
		got.SuggestedSeverity == nil || *got.SuggestedSeverity != "CRITICAL" ||
		len(got.DepartmentIDs()) != 1 || got.DepartmentIDs()[0] != "dept-1" ||
		len(got.Keywords) != 1 || got.Keywords[0] != "ไฟช็อต" ||
		got.Embedding == nil || len(got.Embedding.Values) != 2 ||
		got.ModelVersion == nil || *got.ModelVersion != "gemini/gemini-2.5-flash" {
		t.Fatalf("unexpected completed run: %+v", got)
	}
	if len(auditor.entries) != 1 || auditor.entries[0].EntityType != "AI_RUN" || auditor.entries[0].Action != "ANALYZE_COMPLETED" {
		t.Fatalf("unexpected audit entries: %+v", auditor.entries)
	}
}

func TestTriageRunnerRecordsFailureOnOutage(t *testing.T) {
	repo := &stubAnalysisRepo{}
	auditor := &stubAuditRecorder{}
	runner := NewTriageRunner(
		repo,
		&stubAnalyzer{err: errors.New("upstream timeout")},
		stubTaxonomy{},
		nil,
		nil,
		nil,
		auditor,
		func() time.Time { return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC) },
	)
	runner.AnalyzeRun(t.Context(), domain.Report{ID: "report-2", Version: 2, Title: "T", Description: "D"}, "run-2")
	if repo.failedID != "run-2" || repo.failedMsg == "" {
		t.Fatalf("expected failed run recorded, got id=%q msg=%q", repo.failedID, repo.failedMsg)
	}
	if len(auditor.entries) != 1 || auditor.entries[0].Action != "ANALYZE_FAILED" {
		t.Fatalf("expected ANALYZE_FAILED audit entry, got %+v", auditor.entries)
	}
}

func TestTriageRunnerBoundsTaxonomyAndClampsOutputs(t *testing.T) {
	cats := make([]TaxonomyCategory, 0, 55)
	for i := range 55 {
		cats = append(cats, TaxonomyCategory{
			ID:          fmt.Sprintf("cat-%d", i),
			Name:        strings.Repeat("ห", 150),
			Description: strings.Repeat("ค", 500),
		})
	}
	depts := make([]TaxonomyDepartment, 0, 55)
	for i := range 55 {
		depts = append(depts, TaxonomyDepartment{
			ID:                  fmt.Sprintf("dept-%d", i),
			Name:                strings.Repeat("ง", 150),
			ResponsibilityScope: strings.Repeat("ข", 700),
		})
	}
	repo := &stubAnalysisRepo{}
	analyzer := &stubAnalyzer{
		out: AnalyzeOutput{
			Severity: &AnalyzeSeverity{
				Level:             "HIGH",
				RiskScore:         9.9,
				SafetyRisk:        5,
				OperationalImpact: -1,
				AffectedScope:     4,
				Urgency:           2,
				Confidence:        math.NaN(),
			},
			RecommendedDepartments: []AnalyzeDepartment{
				{DepartmentCode: "dept-0", Confidence: 1.5, Reason: "overshoot"},
			},
			Embedding: &domain.Embedding{
				Model:       "gemini-embedding-001",
				Dimensions:  2,
				TextVersion: "v1",
				Values:      []float64{0.5, math.NaN()},
			},
		},
	}
	runner := NewTriageRunner(
		repo,
		analyzer,
		stubTaxonomy{categories: cats, departments: depts},
		nil,
		nil,
		nil,
		nil,
		func() time.Time { return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC) },
	)

	runner.AnalyzeRun(t.Context(), domain.Report{
		ID:          "report-3",
		Version:     1,
		Title:       "T",
		Description: strings.Repeat("ร", 4500),
	}, "run-3")

	if len(analyzer.lastInput.Categories) != maxTaxonomyItems || len(analyzer.lastInput.Departments) != maxTaxonomyItems {
		t.Fatalf("expected taxonomy capped at %d, got cats=%d depts=%d", maxTaxonomyItems, len(analyzer.lastInput.Categories), len(analyzer.lastInput.Departments))
	}
	if utf8.RuneCountInString(analyzer.lastInput.Categories[0].Name) != maxCategoryNameRunes ||
		utf8.RuneCountInString(analyzer.lastInput.Categories[0].Description) != maxCategoryDescRunes ||
		utf8.RuneCountInString(analyzer.lastInput.Departments[0].Name) != maxDepartmentNameRunes ||
		utf8.RuneCountInString(analyzer.lastInput.Departments[0].ResponsibilityScope) != maxDepartmentScope ||
		utf8.RuneCountInString(analyzer.lastInput.Description) != maxAnalyzeDescRunes {
		t.Fatalf("expected truncated AI inputs, got cat=(%d,%d) dept=(%d,%d) desc=%d",
			utf8.RuneCountInString(analyzer.lastInput.Categories[0].Name),
			utf8.RuneCountInString(analyzer.lastInput.Categories[0].Description),
			utf8.RuneCountInString(analyzer.lastInput.Departments[0].Name),
			utf8.RuneCountInString(analyzer.lastInput.Departments[0].ResponsibilityScope),
			utf8.RuneCountInString(analyzer.lastInput.Description))
	}
	if len(repo.completed) != 1 {
		t.Fatalf("expected 1 completed run, got %d", len(repo.completed))
	}
	got := repo.completed[0]
	if got.SeverityDetails == nil || got.SeverityDetails.RiskScore != 3 ||
		got.SeverityDetails.Factors.SafetyRisk != 3 || got.SeverityDetails.Factors.OperationalImpact != 0 ||
		got.SeverityDetails.Factors.AffectedScope != 3 || got.SeverityDetails.Factors.Urgency != 2 ||
		got.SeverityDetails.Confidence != 0 {
		t.Fatalf("expected clamped severity details, got %+v", got.SeverityDetails)
	}
	if len(got.RecommendedDepartments) != 1 || got.RecommendedDepartments[0].Confidence != 1 {
		t.Fatalf("expected clamped department confidence, got %+v", got.RecommendedDepartments)
	}
	if got.Embedding != nil {
		t.Fatalf("expected non-finite embedding dropped, got %+v", got.Embedding)
	}
}

func TestTriageRunnerMarksFailedWhenCompletePersistsError(t *testing.T) {
	repo := &stubAnalysisRepo{completeErr: errors.New("db write error")}
	auditor := &stubAuditRecorder{}
	runner := NewTriageRunner(
		repo,
		&stubAnalyzer{out: AnalyzeOutput{Keywords: []string{"น้ำรั่ว"}}},
		stubTaxonomy{},
		nil,
		nil,
		nil,
		auditor,
		func() time.Time { return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC) },
	)
	runner.AnalyzeRun(t.Context(), domain.Report{ID: "report-4", Version: 1, Title: "T", Description: "D"}, "run-4")
	if repo.failedID != "run-4" || repo.failedMsg == "" {
		t.Fatalf("expected failed run fallback after Complete error, got id=%q msg=%q", repo.failedID, repo.failedMsg)
	}
	if len(auditor.entries) != 1 || auditor.entries[0].Action != "ANALYZE_FAILED" {
		t.Fatalf("expected ANALYZE_FAILED audit entry, got %+v", auditor.entries)
	}
}

type panickingTriageHook struct{}

func (panickingTriageHook) AnalyzeRun(context.Context, domain.Report, string) {
	panic("boom")
}

func TestDispatchTriageMarksFailedOnPanic(t *testing.T) {
	repo := &stubAnalysisRepo{}
	svc := New(repo, nil, nil, nil, nil, nil, panickingTriageHook{}, nil, nil, func() time.Time {
		return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	})
	svc.dispatchTriage(t.Context(), domain.Report{ID: "report-5", Version: 1}, "run-5")
	svc.WaitTriage()
	if repo.failedID != "run-5" || repo.failedMsg == "" {
		t.Fatalf("expected failed run recorded after panic, got id=%q msg=%q", repo.failedID, repo.failedMsg)
	}
}
