package bootstrap

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	mediaDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/outbound/postgres"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	reportDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/adapters/outbound/postgres"
	reportsApp "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	reportDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type aiRunResponse struct {
	ID                       string   `json:"id"`
	ReportID                 string   `json:"reportId"`
	ReportVersion            int      `json:"reportVersion"`
	Status                   string   `json:"status"`
	IsOutdated               bool     `json:"isOutdated"`
	SuggestedCategoryID      *string  `json:"suggestedCategoryId"`
	CategoryConfidence       *int     `json:"categoryConfidence"`
	SuggestedSeverity        *string  `json:"suggestedSeverity"`
	SeverityRationale        *string  `json:"severityRationale"`
	RecommendedDepartmentIDs []string `json:"recommendedDepartmentIds"`
	Keywords                 []string `json:"keywords"`
	ModelVersion             *string  `json:"modelVersion"`
	ErrorMessage             *string  `json:"errorMessage"`
}

type reportResponse struct {
	ID, Status, Title, Description string
	ReportNumber                   *string
	Version                        int
	Images                         []struct {
		ID, PreviewURL string
		SortOrder      int
	}
	LatestAIRun *aiRunResponse `json:"latestAiRun"`
	CancelledAt *time.Time
}

func readReport(t *testing.T, res response, status int, state string) reportResponse {
	t.Helper()
	res.want(t, status, state)
	var report reportResponse
	if err := json.Unmarshal(res.body, &report); err != nil || report.ID == "" || report.Status != state {
		t.Fatalf("invalid response: %s (%v)", res.body, err)
	}
	return report
}

type failingReportAudit struct {
	fail     bool
	recorder interface {
		Record(context.Context, audit.Entry) error
	}
}

func (a *failingReportAudit) Record(ctx context.Context, e audit.Entry) error {
	if a.fail {
		return errors.New("forced audit failure")
	}
	return a.recorder.Record(ctx, e)
}

type stubRephraser struct {
	fail      bool
	lastInput reportDomain.RephraseInput
}

func (s *stubRephraser) Rephrase(_ context.Context, input reportDomain.RephraseInput) (reportDomain.RephraseResult, error) {
	s.lastInput = input
	if s.fail {
		return reportDomain.RephraseResult{}, errors.New("upstream unavailable")
	}
	return reportDomain.RephraseResult{
		Title:       "Rephrased: " + input.Title,
		Description: "Rephrased: " + input.Description,
	}, nil
}

type stubGeocoder struct {
	mu   sync.Mutex
	name string
	err  error
}

func (g *stubGeocoder) set(name string, err error) {
	g.mu.Lock()
	g.name, g.err = name, err
	g.mu.Unlock()
}

func (g *stubGeocoder) ReverseLookup(_ context.Context, _, _ float64) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.name, g.err
}

type stubAnalyzer struct {
	mu        sync.Mutex
	fail      bool
	calls     int
	lastInput reportsApp.AnalyzeInput
}

func (a *stubAnalyzer) setFail(fail bool) {
	a.mu.Lock()
	a.fail = fail
	a.mu.Unlock()
}

func (a *stubAnalyzer) Analyze(_ context.Context, input reportsApp.AnalyzeInput) (reportsApp.AnalyzeOutput, error) {
	a.mu.Lock()
	a.calls++
	a.lastInput = input
	shouldFail := a.fail
	a.mu.Unlock()
	if shouldFail {
		return reportsApp.AnalyzeOutput{}, errors.New("ai analyze unavailable")
	}
	var catCode, altCode string
	if len(input.Categories) > 0 {
		catCode = input.Categories[0].ID
	}
	if len(input.Categories) > 1 {
		altCode = input.Categories[1].ID
	}
	var depts []reportsApp.AnalyzeDepartment
	if len(input.Departments) > 0 {
		depts = append(depts, reportsApp.AnalyzeDepartment{
			DepartmentCode: input.Departments[0].ID,
			Confidence:     0.92,
			Reason:         "ดูแลพื้นที่ส่วนกลาง",
		})
	}
	return reportsApp.AnalyzeOutput{
		RequestID: "req-analyze-test",
		Provider:  "gemini",
		Model:     "gemini-2.5-flash",
		LatencyMS: 210,
		Classification: &reportsApp.AnalyzeClassification{
			CategoryCode:     catCode,
			Confidence:       0.94,
			AlternativeCodes: []string{altCode},
			Reason:           "ความเสียหายทางเดิน",
		},
		Severity: &reportsApp.AnalyzeSeverity{
			Level:                   "HIGH",
			RiskScore:               1.95,
			SafetyRisk:              2,
			OperationalImpact:       2,
			AffectedScope:           2,
			Urgency:                 2,
			SafetyOverrideTriggered: false,
			Confidence:              0.88,
			Reason:                  "เสี่ยงหกล้มบริเวณทางเดินหลัก",
		},
		RecommendedDepartments: depts,
		Keywords:               []string{"ทางเดิน", `ชำรุด "ขอบทาง", มุม\ซ้าย`},
		Embedding: &reportDomain.Embedding{
			Model:       "gemini-embedding-001",
			Dimensions:  3,
			TextVersion: "v1",
			Values:      []float64{0.6, 0.8, 0.0},
		},
	}, nil
}

func TestReportsLifecyclePostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	now := time.Date(2026, 12, 31, 18, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	app := platform.NewServer(nil, nil)
	origin := "http://localhost:3000"
	settings := config.Auth{AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"}}
	auth, _, locations, recorder := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "other": account("other@ku.th", "other"),
		"reviewer": account("reviewer@ku.th", "reviewer"), "admin": account("admin@ku.th", "admin"),
	}}, clock)
	objects := storage.NewMemory()
	audits := &failingReportAudit{recorder: recorder}
	rephraser := &stubRephraser{}
	analyzer := &stubAnalyzer{}
	geo := &stubGeocoder{}
	_, service, _, err := registerReports(app, db, auth, objects, locations, audits, rephraser, analyzer, geo, clock)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = service.WaitTriage(t.Context()) }()
	_, owner := login(t, app, "owner", "/")
	_, other := login(t, app, "other", "/")
	_, reviewer := login(t, app, "reviewer", "/")
	_, admin := login(t, app, "admin", "/")
	ownerID, _ := me(t, app, owner)
	reviewerID, _ := me(t, app, reviewer)
	exec := func(statement string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(statement, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	exec("WITH updated AS (UPDATE user_roles SET role = 'REVIEWER' WHERE user_id = ? RETURNING user_id) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM updated", reviewerID)

	const reports = "/api/v1/reports"
	const drafts = reports + "/drafts"
	const rephrasePath = reports + "/rephrase"
	const list = "/api/v1/my-reports"
	const images = "/api/v1/media/report-images"
	const fields = `"title":" Broken walkway ","description":" Walkway broken ","locationName":" Campus Gate ","lat":13.85,"lng":100.56`
	send(t, app, "GET", list, "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "POST", rephrasePath, `{"title":"T","description":"D"}`).want(t, 401, "UNAUTHENTICATED")
	send(t, app, "POST", rephrasePath, `{"title":"T","description":"D"}`, admin).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", rephrasePath, `{"title":"T","description":"D"}`, reviewer).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", rephrasePath, `{"title":null,"description":"D"}`, owner).want(t, 400, "INVALID_REQUEST")
	send(t, app, "POST", rephrasePath, `{"title":"   ","description":"D"}`, owner).want(t, 422, "VALIDATION_ERROR")
	exec("INSERT INTO campus_locations (id,name,type,lat,lng,is_active) VALUES (?, 'อาคารศูนย์เรียนรวม 3 (ศร.3)', 'BUILDING', 13.8476, 100.5696, true)", uuid.NewString())
	send(t, app, "POST", rephrasePath, `{"title":" ไฟดับ ","description":" มืดมาก ","locationName":" ตึกอื่น ","lat":13.8484,"lng":100.5696}`, owner).want(t, 200, `"title":"Rephrased: ไฟดับ"`)
	if rephraser.lastInput.LocationName == nil || *rephraser.lastInput.LocationName != "บริเวณใกล้เคียงอาคารศูนย์เรียนรวม 3 (ศร.3)" {
		t.Fatalf("expected nearby pin resolution, got %v", rephraser.lastInput.LocationName)
	}
	send(t, app, "POST", rephrasePath, `{"title":" ไฟดับ ","description":" มืดมาก ","locationName":"จุดที่ปักหมุดในวิทยาเขตบางเขน","lat":13.8476,"lng":100.5696}`, owner).want(t, 200, `"title":"Rephrased: ไฟดับ"`)
	if rephraser.lastInput.LocationName == nil || *rephraser.lastInput.LocationName != "อาคารศูนย์เรียนรวม 3 (ศร.3)" {
		t.Fatalf("expected exact pin resolution, got %v", rephraser.lastInput.LocationName)
	}
	geo.set("คณะวนศาสตร์", nil)
	send(t, app, "POST", rephrasePath, `{"title":" ไฟดับ ","description":" มืดมาก ","locationName":"จุดที่ปักหมุดในวิทยาเขตบางเขน","lat":13.8525,"lng":100.5718}`, owner).want(t, 200, `"title":"Rephrased: ไฟดับ"`)
	if rephraser.lastInput.LocationName == nil || *rephraser.lastInput.LocationName != "คณะวนศาสตร์" {
		t.Fatalf("expected reverse geocoded faculty name, got %v", rephraser.lastInput.LocationName)
	}
	geo.set("", nil)
	send(t, app, "POST", rephrasePath, `{"title":" ไฟดับ ","description":" มืดมาก ","locationName":"จุดที่ปักหมุดในวิทยาเขตบางเขน","lat":13.8570,"lng":100.5790}`, owner).want(t, 200, `"title":"Rephrased: ไฟดับ"`)
	if rephraser.lastInput.LocationName == nil || *rephraser.lastInput.LocationName != "วิทยาเขตบางเขน" {
		t.Fatalf("expected campus fallback when no specific match, got %v", rephraser.lastInput.LocationName)
	}
	rephraser.fail = true
	send(t, app, "POST", rephrasePath, `{"title":"ไฟดับ","description":"มืดมาก"}`, owner).want(t, 503, "SERVICE_UNAVAILABLE")
	rephraser.fail = false
	for range 5 {
		send(t, app, "POST", rephrasePath, `{"title":"ไฟดับ","description":"มืดมาก"}`, owner).want(t, 200, "Rephrased")
	}
	send(t, app, "POST", rephrasePath, `{"title":"ไฟดับ","description":"มืดมาก"}`, owner).want(t, 429, "RATE_LIMITED")
	// A different reporter has an independent bucket, and advancing the window resets the limit.
	send(t, app, "POST", rephrasePath, `{"title":"ไฟดับ","description":"มืดมาก"}`, other).want(t, 200, "Rephrased")
	now = now.Add(time.Minute + time.Second)
	send(t, app, "POST", rephrasePath, `{"title":"ไฟดับ","description":"มืดมาก"}`, owner).want(t, 200, "Rephrased")
	now = time.Date(2026, 12, 31, 18, 0, 0, 0, time.UTC)
	send(t, app, "POST", drafts, `{}`, admin).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", drafts, `{}`, reviewer).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", drafts, "", owner).want(t, 415, "UNSUPPORTED_MEDIA_TYPE")
	send(t, app, "POST", drafts, `{"unexpected":1}`, owner).want(t, 400, "INVALID_REQUEST")
	send(t, app, "POST", drafts, `{"title":null}`, owner).want(t, 400, "INVALID_REQUEST")
	send(t, app, "POST", drafts, `{"imageIds":["bad"]}`, owner).want(t, 400, "INVALID_REQUEST")
	req := httptest.NewRequestWithContext(t.Context(), "POST", drafts, strings.NewReader("{}"))
	req.AddCookie(owner)
	req.Header.Set("Origin", "https://other.example")
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("origin status %d", res.StatusCode)
	}
	send(t, app, "POST", reports, `{`+fields+`,"imageIds":[]}`, owner).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "POST", reports, `{"description":"Missing title","locationName":"Gate","lat":13.85,"lng":100.56,"imageIds":["`+uuid.NewString()+`"]}`, owner).want(t, 422, "VALIDATION_ERROR")
	send(t, app, "POST", drafts, `{"imageIds":["`+uuid.NewString()+`"]}`, owner).want(t, 422, "VALIDATION_ERROR")
	locationID := uuid.NewString()
	exec("INSERT INTO campus_locations (id,name,type,lat,lng,is_active) VALUES (?, 'Unavailable Gate', 'BUILDING', 13.85,100.56,false)", locationID)
	send(t, app, "POST", drafts, `{"locationId":"`+locationID+`"}`, owner).want(t, 422, "LOCATION_UNAVAILABLE")

	var fixture bytes.Buffer
	if err := png.Encode(&fixture, image.NewNRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	repository := mediaDB.New(db)
	upload := func(cookie *http.Cookie) media.ReportImage {
		t.Helper()
		result := mediaUpload(t, app, cookie, origin, fixture.Bytes())
		result.want(t, 201, "imageId")
		var data struct{ ImageID string }
		if err := json.Unmarshal(result.body, &data); err != nil {
			t.Fatal(err)
		}
		img, err := repository.ByID(ctx, data.ImageID)
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	first, second, foreign := upload(owner), upload(owner), upload(other)
	send(t, app, "POST", drafts, fmt.Sprintf(`{"imageIds":[%q]}`, foreign.ID), owner).want(t, 403, "FORBIDDEN")
	draft := readReport(t, send(t, app, "POST", drafts, fmt.Sprintf(`{"imageIds":[%q,%q]}`, first.ID, second.ID), owner), 201, "DRAFT")
	path := reports + "/" + draft.ID
	if draft.ReportNumber != nil || len(draft.Images) != 2 || draft.Images[1].ID != second.ID || draft.Images[1].SortOrder != 1 {
		t.Fatalf("invalid draft attachments: %+v", draft)
	}
	send(t, app, "GET", images+"/"+first.ID, "", owner).want(t, 200, "PNG")
	send(t, app, "GET", images+"/"+first.ID, "", reviewer).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", path, "", other).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", path, "", admin).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", path+"/cancel", "{}", owner).want(t, 409, "TRANSITION_FORBIDDEN")

	patch := fmt.Sprintf(`{%s,"imageIds":[%q]}`, fields, second.ID)
	audits.fail = true
	send(t, app, "PATCH", path+"/draft", patch, owner).want(t, 500, "INTERNAL_ERROR")
	audits.fail = false
	if img, err := repository.ByID(ctx, first.ID); err != nil || img.ReportID == nil || *img.ReportID != draft.ID {
		t.Fatalf("rollback lost attachment: %+v %v", img, err)
	}
	if _, err := objects.Get(ctx, first.StorageKey); err != nil {
		t.Fatal(err)
	}
	draft = readReport(t, send(t, app, "PATCH", path+"/draft", patch, owner), 200, "DRAFT")
	if len(draft.Images) != 1 || draft.Images[0].ID != second.ID || draft.Title != "Broken walkway" || draft.Description != "Walkway broken" {
		t.Fatalf("draft patch: %+v", draft)
	}
	if _, err := objects.Get(ctx, first.StorageKey); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("detached object: %v", err)
	}

	var deptID string
	if err := db.DB(ctx).Raw("SELECT id FROM departments WHERE is_active ORDER BY name, id LIMIT 1").Scan(&deptID).Error; err != nil || deptID == "" {
		deptID = uuid.NewString()
		exec("INSERT INTO departments (id,name,responsibility_scope,is_active) VALUES (?, 'กองอาคารสถานที่ทดสอบ', 'ซ่อมบำรุงอาคารและทางเดิน', true)", deptID)
	}
	submitted := readReport(t, send(t, app, "POST", path+"/submit", "{}", owner), 200, "PENDING_REVIEW")
	if submitted.ReportNumber == nil || !regexp.MustCompile(`^RPT-2027-[0-9]{5}$`).MatchString(*submitted.ReportNumber) || submitted.Version != 1 {
		t.Fatalf("submit: %+v", submitted)
	}
	if submitted.LatestAIRun == nil || submitted.LatestAIRun.Status != "PENDING" || submitted.LatestAIRun.ReportVersion != 1 {
		t.Fatalf("expected initial PENDING AI run, got %+v", submitted.LatestAIRun)
	}
	if err := service.WaitTriage(ctx); err != nil {
		t.Fatalf("wait triage v1: %v", err)
	}
	v1RunID := submitted.LatestAIRun.ID
	send(t, app, "POST", path+"/submit", "{}", owner).want(t, 409, "TRANSITION_FORBIDDEN")
	for _, viewer := range []*http.Cookie{owner, reviewer} {
		send(t, app, "GET", images+"/"+second.ID, "", viewer).want(t, 200, "PNG")
		view := readReport(t, send(t, app, "GET", path, "", viewer), 200, "PENDING_REVIEW")
		if len(view.Images) != 1 || view.Images[0].PreviewURL != images+"/"+second.ID {
			t.Fatalf("detail: %+v", view)
		}
		if view.LatestAIRun == nil || view.LatestAIRun.Status != "COMPLETED" || view.LatestAIRun.IsOutdated ||
			view.LatestAIRun.SuggestedCategoryID == nil || view.LatestAIRun.CategoryConfidence == nil || *view.LatestAIRun.CategoryConfidence != 94 ||
			view.LatestAIRun.SuggestedSeverity == nil || *view.LatestAIRun.SuggestedSeverity != "HIGH" ||
			len(view.LatestAIRun.RecommendedDepartmentIDs) != 1 || view.LatestAIRun.RecommendedDepartmentIDs[0] != deptID ||
			len(view.LatestAIRun.Keywords) != 2 {
			t.Fatalf("expected completed AI run on detail, got %+v", view.LatestAIRun)
		}
	}
	var embDims int
	if err := db.DB(ctx).Raw("SELECT embedding_dimensions FROM ai_analysis_runs WHERE id = ?", v1RunID).Scan(&embDims).Error; err != nil || embDims != 3 {
		t.Fatalf("expected persisted embedding_dimensions=3, got %d (%v)", embDims, err)
	}
	var sevRisk float64
	if err := db.DB(ctx).Raw("SELECT risk_score FROM ai_analysis_severity_details WHERE analysis_run_id = ?", v1RunID).Scan(&sevRisk).Error; err != nil || sevRisk != 1.95 {
		t.Fatalf("expected persisted severity detail risk_score=1.95, got %v (%v)", sevRisk, err)
	}
	var recDeptID string
	if err := db.DB(ctx).Raw("SELECT department_id FROM ai_analysis_recommended_departments WHERE analysis_run_id = ? AND rank = 1", v1RunID).Scan(&recDeptID).Error; err != nil || recDeptID != deptID {
		t.Fatalf("expected persisted recommended department %s, got %q (%v)", deptID, recDeptID, err)
	}
	noEmbMap, err := reportDB.New(db).LatestByReportIDs(ctx, []string{submitted.ID}, false)
	if err != nil || noEmbMap[submitted.ID].Embedding != nil || noEmbMap[submitted.ID].SeverityDetails == nil {
		t.Fatalf("expected embedding omitted when includeEmbedding=false, got %+v (%v)", noEmbMap[submitted.ID], err)
	}
	runsMap, err := reportDB.New(db).LatestByReportIDs(ctx, []string{submitted.ID}, true)
	if err != nil || runsMap[submitted.ID].Embedding == nil || len(runsMap[submitted.ID].Embedding.Values) != 3 || runsMap[submitted.ID].Embedding.Values[0] != 0.6 ||
		runsMap[submitted.ID].SeverityDetails == nil || runsMap[submitted.ID].SeverityDetails.RiskScore != 1.95 ||
		len(runsMap[submitted.ID].RecommendedDepartments) != 1 || runsMap[submitted.ID].RecommendedDepartments[0].DepartmentID != deptID ||
		len(runsMap[submitted.ID].Keywords) != 2 || runsMap[submitted.ID].Keywords[1] != `ชำรุด "ขอบทาง", มุม\ซ้าย` {
		t.Fatalf("expected round-tripped normalized AI run, got %+v (%v)", runsMap[submitted.ID], err)
	}
	send(t, app, "GET", images+"/"+second.ID, "", other).want(t, 404, "NOT_FOUND")
	send(t, app, "PATCH", path, `{`+fields+`}`, other).want(t, 404, "NOT_FOUND")
	send(t, app, "PATCH", path, `{"description":"No title","locationName":"Gate","lat":13.85,"lng":100.56}`, owner).want(t, 422, "VALIDATION_ERROR")
	edited := readReport(t, send(t, app, "PATCH", path, `{"title":" Cracked sidewalk ","description":" Walkway broken ","locationName":" Campus Gate ","lat":13.85,"lng":100.56}`, owner), 200, "PENDING_REVIEW")
	if edited.Version != 2 || edited.Title != "Cracked sidewalk" {
		t.Fatalf("version = %d, title = %q", edited.Version, edited.Title)
	}
	if err := service.WaitTriage(ctx); err != nil {
		t.Fatalf("wait triage v2: %v", err)
	}
	var v1Outdated bool
	if err := db.DB(ctx).Raw("SELECT is_outdated FROM ai_analysis_runs WHERE id = ?", v1RunID).Scan(&v1Outdated).Error; err != nil || !v1Outdated {
		t.Fatalf("expected v1 AI run marked outdated after edit, got %v (%v)", v1Outdated, err)
	}
	editedView := readReport(t, send(t, app, "GET", path, "", owner), 200, "PENDING_REVIEW")
	if editedView.LatestAIRun == nil || editedView.LatestAIRun.ReportVersion != 2 || editedView.LatestAIRun.Status != "COMPLETED" || editedView.LatestAIRun.IsOutdated {
		t.Fatalf("expected completed v2 AI run, got %+v", editedView.LatestAIRun)
	}
	exact := list + "?status=PENDING_REVIEW&q=sidewalk&reportNumber=" + url.QueryEscape(*submitted.ReportNumber)
	send(t, app, "GET", exact, "", owner).want(t, 200, `"totalItems":1`)
	send(t, app, "GET", exact, "", other).want(t, 200, `"totalItems":0`)
	missing := reports + "/" + uuid.NewString()
	send(t, app, "GET", missing, "", owner).want(t, 404, "NOT_FOUND")
	send(t, app, "POST", missing+"/cancel", "{}", owner).want(t, 404, "NOT_FOUND")

	audits.fail = true
	send(t, app, "POST", path+"/cancel", "{}", owner).want(t, 500, "INTERNAL_ERROR")
	audits.fail = false
	rolledBack := readReport(t, send(t, app, "GET", path, "", owner), 200, "PENDING_REVIEW")
	if rolledBack.CancelledAt != nil || rolledBack.Version != edited.Version || len(rolledBack.Images) != len(editedView.Images) {
		t.Fatalf("failed cancellation changed the pending report: %+v", rolledBack)
	}
	cancelled := readReport(t, send(t, app, "POST", path+"/cancel", "{}", owner), 200, "CANCELLED")
	if cancelled.CancelledAt == nil {
		t.Fatal("missing cancellation time")
	}
	send(t, app, "GET", images+"/"+second.ID, "", reviewer).want(t, 404, "NOT_FOUND")
	send(t, app, "GET", images+"/"+second.ID, "", owner).want(t, 200, "PNG")

	publicImage := upload(owner)
	analyzer.setFail(true)
	direct := readReport(t, send(t, app, "POST", reports, fmt.Sprintf(`{%s,"imageIds":[%q]}`, fields, publicImage.ID), owner), 201, "PENDING_REVIEW")
	if err := service.WaitTriage(ctx); err != nil {
		t.Fatalf("wait triage outage: %v", err)
	}
	analyzer.setFail(false)
	failedView := readReport(t, send(t, app, "GET", reports+"/"+direct.ID, "", owner), 200, "PENDING_REVIEW")
	if failedView.LatestAIRun == nil || failedView.LatestAIRun.Status != "FAILED" || failedView.LatestAIRun.ErrorMessage == nil || *failedView.LatestAIRun.ErrorMessage == "" {
		t.Fatalf("expected non-blocking FAILED AI run on outage, got %+v", failedView.LatestAIRun)
	}
	staleRunID := uuid.NewString()
	exec("INSERT INTO ai_analysis_runs (id,report_id,report_version,status,created_at,updated_at) VALUES (?,?,1,'PENDING',?,?)",
		staleRunID, direct.ID, now.Add(-10*time.Minute), now.Add(-10*time.Minute))
	if swept, err := service.FailStaleAIRuns(ctx); err != nil || swept != 1 {
		t.Fatalf("expected 1 stale pending AI run swept, got %d (%v)", swept, err)
	}
	var sweptStatus string
	if err := db.DB(ctx).Raw("SELECT status FROM ai_analysis_runs WHERE id = ?", staleRunID).Scan(&sweptStatus).Error; err != nil || sweptStatus != "FAILED" {
		t.Fatalf("expected stale run marked FAILED, got %q (%v)", sweptStatus, err)
	}
	ticketID := uuid.NewString()
	exec(`INSERT INTO tickets (id,ticket_number,title,summary,category_id,severity,location_name,lat,lng,confirmed_by,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
		SELECT ?, 'TKT-2027-00001', 'Walkway', 'Broken walkway', id, 'HIGH', 'Campus Gate', 13.85, 100.56, ?,2,2,2,2,2,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}'
		FROM categories ORDER BY id LIMIT 1`, ticketID, reviewerID)
	exec("UPDATE reports SET status='CONFIRMED',ticket_id=? WHERE id=?", ticketID, direct.ID)
	public := send(t, app, "GET", images+"/"+publicImage.ID, "", admin)
	public.want(t, 200, "PNG")
	if public.Header.Get("Cache-Control") != "private, no-store" {
		t.Fatal(public.Header)
	}
	send(t, app, "GET", reports+"/"+direct.ID, "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", reports+"/"+direct.ID, "", reviewer).want(t, 200, "CONFIRMED")

	expiredDraftImage := upload(owner)
	oldDraft := readReport(t, send(t, app, "POST", drafts, fmt.Sprintf(`{"imageIds":[%q]}`, expiredDraftImage.ID), owner), 201, "DRAFT")
	freshDraft := readReport(t, send(t, app, "POST", drafts, `{}`, owner), 201, "DRAFT")
	cutoff := now.AddDate(0, 0, -30)
	exec("UPDATE reports SET created_at=? WHERE id IN (?,?)", cutoff, oldDraft.ID, direct.ID)
	exec("UPDATE reports SET cancelled_at=? WHERE id=?", cutoff, cancelled.ID)
	freshCancelledID, pendingID, rejectedID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	insertOld := func(id, number, status string, cancelledAt *time.Time, reason *string) {
		exec(`INSERT INTO reports (id,reporter_id,report_number,status,title,description,location_name,lat,lng,created_at,submitted_at,cancelled_at,rejection_reason)
			VALUES (?,?,?,?,'Old issue','Issue','Gate',13.85,100.56,?,?,?,?)`, id, ownerID, number, status, cutoff, cutoff, cancelledAt, reason)
	}
	reason := "Test rejection"
	freshCancellation := cutoff.Add(time.Second)
	insertOld(freshCancelledID, "RPT-2026-00003", "CANCELLED", &freshCancellation, nil)
	insertOld(pendingID, "RPT-2026-00004", "PENDING_REVIEW", nil, nil)
	insertOld(rejectedID, "RPT-2026-00005", "REJECTED", nil, &reason)
	audits.fail = true
	if totals, err := service.PurgeExpiredReports(ctx); err == nil || totals.Total != 0 {
		t.Fatalf("purge rollback: %+v %v", totals, err)
	}
	audits.fail = false
	if _, err := objects.Get(ctx, expiredDraftImage.StorageKey); err != nil {
		t.Fatal(err)
	}
	totals, err := service.PurgeExpiredReports(ctx)
	if err != nil || totals.Draft != 1 || totals.Cancelled != 1 {
		t.Fatalf("purge: %+v %v", totals, err)
	}
	for _, img := range []media.ReportImage{second, expiredDraftImage} {
		if _, err := repository.ByID(ctx, img.ID); !errors.Is(err, media.ErrNotFound) {
			t.Fatalf("cascade: %v", err)
		}
		if _, err := objects.Get(ctx, img.StorageKey); !errors.Is(err, storage.ErrObjectNotFound) {
			t.Fatalf("purged object: %v", err)
		}
	}
	for _, id := range []string{freshDraft.ID, freshCancelledID, pendingID, rejectedID, direct.ID} {
		send(t, app, "GET", reports+"/"+id, "", owner).want(t, 200, id)
	}
	results := make(chan error, 2)
	actor := identity.User{ID: ownerID, IsActive: true, Roles: []identity.Role{identity.Reporter}}
	for range 2 {
		go func() {
			_, err := service.CancelPendingReport(ctx, actor, pendingID)
			results <- err
		}()
	}
	wins := 0
	for range 2 {
		switch err := <-results; {
		case err == nil:
			wins++
		case !errors.Is(err, reportDomain.ErrTransition):
			t.Fatal(err)
		}
	}
	if wins != 1 {
		t.Fatalf("concurrent cancellations accepted: %d", wins)
	}
	var count int64
	err = db.DB(ctx).Table("audit_logs").Where("entity_type='RETENTION' AND action='PURGE_EXPIRED_REPORTS' AND actor_type='SYSTEM'").
		Where("details @> '{\"draftPurged\":1,\"cancelledPurged\":1,\"imagesCleaned\":2}'").Count(&count).Error
	if err != nil || count != 1 {
		t.Fatalf("retention audit count = %d, error = %v", count, err)
	}
}
