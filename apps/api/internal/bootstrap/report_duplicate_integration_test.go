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
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	mediaDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/outbound/postgres"
	mediaApp "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type duplicateTestStore struct {
	mediaApp.ObjectStore
	keys      []string
	failOnPut int
}

func (s *duplicateTestStore) Put(ctx context.Context, key, mime string, data []byte) error {
	s.keys = append(s.keys, key)
	if err := s.ObjectStore.Put(ctx, key, mime, data); err != nil {
		return err
	}
	if len(s.keys) == s.failOnPut {
		return errors.New("simulated lost upload response")
	}
	return nil
}

func TestDuplicateReportDraftPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	now := time.Date(2026, 12, 31, 18, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	app := platform.NewServer(nil, nil)
	const origin = "http://localhost:3000"
	auth, _, master, recorder := registerIdentity(app, db, config.Auth{
		AppBaseURL: origin, BootstrapAdminEmails: []string{"admin@ku.th"},
	}, provider{accounts: map[string]identity.ExternalIdentity{
		"owner": account("owner@ku.th", "owner"), "other": account("other@ku.th", "other"),
		"admin": account("admin@ku.th", "admin"), "reviewer": account("reviewer@ku.th", "reviewer"),
	}}, clock)

	objects := &duplicateTestStore{ObjectStore: storage.NewMemory()}
	if endpoint := os.Getenv("KU_SPOT_TEST_S3_ENDPOINT"); endpoint != "" {
		store, err := storage.NewS3(config.Storage{
			Endpoint: endpoint, Region: "us-east-1", Bucket: "ku-spot-duplicate-draft-test",
			AccessKeyID:     os.Getenv("KU_SPOT_TEST_S3_ACCESS_KEY_ID"),
			SecretAccessKey: os.Getenv("KU_SPOT_TEST_S3_SECRET_ACCESS_KEY"),
			UsePathStyle:    true, AutoCreateBucket: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := store.Initialize(ctx); err != nil {
			t.Fatal(err)
		}
		objects.ObjectStore = store
	}
	t.Cleanup(func() {
		for _, key := range objects.keys {
			if err := objects.Delete(context.Background(), key); err != nil && !errors.Is(err, storage.ErrObjectNotFound) {
				t.Error(err)
			}
		}
	})
	_, service, _, err := registerReports(app, db, auth, objects, master, recorder, nil, nil, nil, clock)
	if err != nil {
		t.Fatal(err)
	}
	_, owner := login(t, app, "owner", "/")
	_, other := login(t, app, "other", "/")
	_, admin := login(t, app, "admin", "/")
	_, reviewer := login(t, app, "reviewer", "/")
	reviewerID, _ := me(t, app, reviewer)
	ownerID, _ := me(t, app, owner)
	exec := func(query string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(query, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	exec("WITH updated AS (UPDATE user_roles SET role='REVIEWER' WHERE user_id=? RETURNING user_id) INSERT INTO reviewer_campuses (user_id, campus_id) SELECT user_id, (SELECT id FROM campuses WHERE code = 'BKN') FROM updated", reviewerID)
	const reports = "/api/v1/reports"
	const duplicate = "/duplicate-draft"
	locationID := uuid.NewString()
	exec("INSERT INTO campus_locations (id,name,type,lat,lng,is_active) VALUES (?, 'Campus Gate', 'BUILDING', 13.85,100.56,true)", locationID)

	createPending := func(locationJSON string) reportResponse {
		t.Helper()
		ids := make([]string, 0, 2)
		for width := 2; width <= 3; width++ {
			var pngBytes bytes.Buffer
			if err := png.Encode(&pngBytes, image.NewGray(image.Rect(0, 0, width, 2))); err != nil {
				t.Fatal(err)
			}
			res := mediaUpload(t, app, owner, origin, pngBytes.Bytes())
			res.want(t, 201, "imageId")
			var payload struct{ ImageID string }
			if err := json.Unmarshal(res.body, &payload); err != nil {
				t.Fatal(err)
			}
			ids = append(ids, payload.ImageID)
		}
		body := fmt.Sprintf(`{"title":"Broken path","description":"Near the library","locationId":%s,"locationName":"Campus Gate","locationDetailNote":"Ground floor","lat":13.85,"lng":100.56,"imageIds":[%q,%q]}`, locationJSON, ids[1], ids[0])
		return readReport(t, send(t, app, "POST", reports, body, owner), 201, "PENDING_REVIEW")
	}
	rejected := createPending(fmt.Sprintf("%q", locationID))
	cancelled := createPending("null")
	send(t, app, "POST", reports+"/"+cancelled.ID+duplicate, "{}", owner).want(t, 409, "TRANSITION_FORBIDDEN")
	send(t, app, "POST", "/api/v1/reviewer/reports/"+rejected.ID+"/reject",
		`{"expectedVersion":1,"reason":"Insufficient detail"}`, reviewer).want(t, 200, "REJECTED")
	exec("UPDATE reports SET version=3, ai_generated_title='AI title' WHERE id=?", rejected.ID)
	send(t, app, "POST", reports+"/"+cancelled.ID+"/cancel", "{}", owner).want(t, 200, "CANCELLED")
	path := reports + "/" + rejected.ID + duplicate
	send(t, app, "POST", path, "{}", other).want(t, 404, "NOT_FOUND")
	send(t, app, "POST", path, "{}", reviewer).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", path, "{}", admin).want(t, 403, "ADMIN_NON_OPERATIONAL")
	send(t, app, "POST", path, "{}").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "POST", reports+"/"+uuid.NewString()+duplicate, "{}", owner).want(t, 404, "NOT_FOUND")
	send(t, app, "POST", reports+"/invalid"+duplicate, "{}", owner).want(t, 400, "INVALID_REQUEST")
	for _, body := range []string{"null", "{", "[]", `{"title":"override"}`, "{} {}"} {
		send(t, app, "POST", path, body, owner).want(t, 400, "INVALID_REQUEST")
	}
	send(t, app, "POST", path, "", owner).want(t, 415, "UNSUPPORTED_MEDIA_TYPE")
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, path, strings.NewReader("{}"))
	req.Header.Set("Origin", "https://elsewhere.example")
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(owner)
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("cross-origin copy returned %d", res.StatusCode)
	}

	pending := createPending("null")
	ticketID := uuid.NewString()
	exec(`INSERT INTO tickets (id,ticket_number,title,summary,category_id,severity,location_name,lat,lng,confirmed_by,safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot)
		SELECT ?, 'TKT-2026-00001', 'Path', 'Broken path', id, 'HIGH', 'Campus Gate', 13.85, 100.56, ?,2,2,2,2,2,false,'{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}'
		FROM categories ORDER BY id LIMIT 1`, ticketID, reviewerID)
	exec("UPDATE reports SET status='CONFIRMED',ticket_id=? WHERE id=?", ticketID, pending.ID)
	send(t, app, "POST", reports+"/"+pending.ID+duplicate, "{}", owner).want(t, 409, "TRANSITION_FORBIDDEN")
	send(t, app, "POST", reports+"/"+pending.ID+duplicate, "{}", other).want(t, 404, "NOT_FOUND")

	checkMissing := func(keys []string) {
		t.Helper()
		for _, key := range keys {
			if _, err := objects.Get(ctx, key); !errors.Is(err, storage.ErrObjectNotFound) {
				t.Fatalf("object %s should be absent, got %v", key, err)
			}
		}
	}
	for _, failure := range []struct {
		name   string
		status int
		code   string
	}{
		{"storage", 503, "SERVICE_UNAVAILABLE"},
		{"database", 500, "INTERNAL_ERROR"},
	} {
		t.Run(failure.name, func(t *testing.T) {
			start := len(objects.keys)
			if failure.name == "storage" {
				objects.failOnPut = start + 2
				defer func() { objects.failOnPut = 0 }()
			} else {
				exec(`ALTER TABLE audit_logs ADD CONSTRAINT test_reject_duplicate_audit
					CHECK (action <> 'DUPLICATE_DRAFT')`)
				defer exec("ALTER TABLE audit_logs DROP CONSTRAINT test_reject_duplicate_audit")
			}
			send(t, app, "POST", path, "{}", owner).want(t, failure.status, failure.code)
			keys := objects.keys[start:]
			if len(keys) != 2 {
				t.Fatalf("wanted two attempted uploads, got %v", keys)
			}
			checkMissing(keys)
			var count int64
			for _, query := range []string{
				"SELECT count(*) FROM reports WHERE status='DRAFT'",
				"SELECT count(*) FROM report_images WHERE storage_key IN (?, ?)",
				"SELECT count(*) FROM audit_logs WHERE action='DUPLICATE_DRAFT'",
			} {
				args := []any{}
				if strings.Contains(query, "?") {
					args = []any{keys[0], keys[1]}
				}
				if err := db.DB(ctx).Raw(query, args...).Scan(&count).Error; err != nil || count != 0 {
					t.Fatalf("rollback left %d rows for %q (%v)", count, query, err)
				}
			}
		})
	}

	repo := mediaDB.New(db)
	type preview struct {
		id, key string
		data    []byte
	}
	var cancelledSource, cancelledDraft []preview
	for _, source := range []struct {
		reportResponse
		status string
	}{{rejected, "REJECTED"}, {cancelled, "CANCELLED"}} {
		sourcePath := reports + "/" + source.ID
		before := send(t, app, "GET", sourcePath, "", owner)
		res := send(t, app, "POST", sourcePath+duplicate, "{}", owner)
		draft := readReport(t, res, 201, "DRAFT")
		if draft.ID == source.ID || draft.ReportNumber != nil || draft.Version != 1 ||
			draft.Title != source.Title || draft.Description != source.Description ||
			draft.CancelledAt != nil || draft.LatestAIRun != nil || len(draft.Images) != 2 {
			t.Fatalf("unexpected draft: %s", res.body)
		}
		var detail map[string]json.RawMessage
		if err := json.Unmarshal(res.body, &detail); err != nil {
			t.Fatal(err)
		}
		for _, key := range []string{"submittedAt", "reviewedAt", "reviewedBy", "aiGeneratedTitle", "rejectionReason", "requestedTargetTicketId", "ticketId"} {
			if string(detail[key]) != "null" {
				t.Fatalf("draft %s: %s", key, detail[key])
			}
		}
		var original map[string]json.RawMessage
		if err := json.Unmarshal(before.body, &original); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(detail["location"], original["location"]) {
			t.Fatalf("location changed: %s vs %s", detail["location"], original["location"])
		}
		after := send(t, app, "GET", sourcePath, "", owner)
		if !bytes.Equal(before.body, after.body) {
			t.Fatalf("source changed: %s vs %s", before.body, after.body)
		}
		for i, image := range draft.Images {
			copyRow, err := repo.ByID(ctx, image.ID)
			if err != nil {
				t.Fatal(err)
			}
			sourceRow, err := repo.ByID(ctx, source.Images[i].ID)
			if err != nil {
				t.Fatal(err)
			}
			data, err := objects.Get(ctx, sourceRow.StorageKey)
			if err != nil {
				t.Fatal(err)
			}
			if copyRow.ID == sourceRow.ID || copyRow.StorageKey == sourceRow.StorageKey ||
				copyRow.ReportID == nil || *copyRow.ReportID != draft.ID || copyRow.UploadedBy != ownerID ||
				copyRow.SortOrder != sourceRow.SortOrder || image.SortOrder != i || copyRow.ExpiresAt != nil ||
				!copyRow.EXIFStripped || copyRow.FileName != sourceRow.FileName ||
				copyRow.MIMEType != sourceRow.MIMEType || copyRow.SizeBytes != sourceRow.SizeBytes {
				t.Fatalf("unexpected clone metadata: %+v", copyRow)
			}
			got := send(t, app, "GET", image.PreviewURL, "", owner)
			if got.StatusCode != 200 || !bytes.Equal(got.body, data) {
				t.Fatalf("invalid cloned preview: %d", got.StatusCode)
			}
			send(t, app, "GET", image.PreviewURL, "", other).want(t, 404, "NOT_FOUND")
			if source.status == "CANCELLED" {
				cancelledSource = append(cancelledSource, preview{sourceRow.ID, sourceRow.StorageKey, data})
				cancelledDraft = append(cancelledDraft, preview{copyRow.ID, copyRow.StorageKey, data})
			}
		}
		var count int64
		err := db.DB(ctx).Raw(`SELECT count(*) FROM audit_logs WHERE entity_type='REPORT'
			AND entity_id=? AND actor_user_id=? AND action='DUPLICATE_DRAFT'
			AND details = jsonb_build_object('sourceReportId', CAST(? AS text),
			    'sourceStatus', CAST(? AS text), 'clonedImageCount', 2)`,
			draft.ID, ownerID, source.ID, source.status).Scan(&count).Error
		if err != nil || count != 1 {
			t.Fatalf("audit count %d (%v)", count, err)
		}
		send(t, app, "POST", reports+"/"+draft.ID+duplicate, "{}", owner).want(t, 409, "TRANSITION_FORBIDDEN")
	}

	exec("UPDATE reports SET cancelled_at=? WHERE id=?", now.AddDate(0, 0, -30), cancelled.ID)
	totals, err := service.PurgeExpiredReports(ctx)
	if err != nil || totals.Cancelled != 1 || totals.Draft != 0 {
		t.Fatalf("unexpected purge: %+v (%v)", totals, err)
	}
	send(t, app, "POST", reports+"/"+cancelled.ID+duplicate, "{}", owner).want(t, 404, "NOT_FOUND")
	for _, source := range cancelledSource {
		checkMissing([]string{source.key})
		send(t, app, "GET", mediaApp.PreviewURL(source.id), "", owner).want(t, 404, "NOT_FOUND")
	}
	for _, clone := range cancelledDraft {
		raw, err := objects.Get(ctx, clone.key)
		res := send(t, app, "GET", mediaApp.PreviewURL(clone.id), "", owner)
		if err != nil || !slices.Equal(raw, clone.data) || res.StatusCode != 200 || !bytes.Equal(res.body, clone.data) {
			t.Fatalf("purge affected Draft image %s: HTTP %d, storage %v", clone.id, res.StatusCode, err)
		}
	}

	t.Run("disabled preset remains usable as a pin", func(t *testing.T) {
		sourcePath := reports + "/" + rejected.ID
		exec("UPDATE campus_locations SET is_active = false WHERE id = ?", locationID)
		type location struct {
			ID         *string `json:"locationId"`
			Name       string  `json:"locationName"`
			DetailNote string  `json:"detailNote"`
			Lat, Lng   float64
		}
		readLocation := func(res response) location {
			t.Helper()
			var payload struct{ Location location }
			if err := json.Unmarshal(res.body, &payload); err != nil {
				t.Fatalf("invalid Report location: %s (%v)", res.body, err)
			}
			return payload.Location
		}
		before := send(t, app, "GET", sourcePath, "", owner)
		before.want(t, 200, "REJECTED")
		want := readLocation(before)
		if want.ID == nil || *want.ID != locationID {
			t.Fatalf("source lacks its original preset: %s", before.body)
		}
		want.ID = nil

		res := send(t, app, "POST", sourcePath+duplicate, "{}", owner)
		draft := readReport(t, res, 201, "DRAFT")
		if got := readLocation(res); got != want {
			t.Fatalf("copied location = %+v, want %+v", got, want)
		}
		after := send(t, app, "GET", sourcePath, "", owner)
		if !bytes.Equal(before.body, after.body) {
			t.Fatalf("source changed: %s vs %s", before.body, after.body)
		}

		saved := send(t, app, "PATCH", reports+"/"+draft.ID+"/draft", "{}", owner)
		readReport(t, saved, 200, "DRAFT")
		if got := readLocation(saved); got != want {
			t.Fatalf("saved location = %+v, want %+v", got, want)
		}
	})
}
