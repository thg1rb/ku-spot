package bootstrap

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func TestAdminGovernancePostgres(t *testing.T) {
	const bangkhen = "b5500000-0000-4000-8000-000000000001"
	const sriracha = "b5500000-0000-4000-8000-000000000003"
	db := testDatabase(t)
	app := platform.NewServer(nil, nil)
	settings := config.Auth{AppBaseURL: "http://localhost:3000", BootstrapAdminEmails: []string{"global@ku.th"}}
	auth, _, _, _ := registerIdentity(app, db, settings, provider{accounts: map[string]identity.ExternalIdentity{
		"global": account("global@ku.th", "global"), "bkn": account("bkn@ku.th", "bkn"),
		"src": account("src@ku.th", "src"), "worker": account("worker@ku.th", "worker"),
		"specialist": account("specialist@ku.th", "specialist"),
	}}, time.Now)
	analyticsHTTP.Register(app.Group("/api/v1"), analytics.Service{Store: analyticsDB.Repository{DB: db}}, auth)
	session := func(name string) (string, *http.Cookie) {
		t.Helper()
		_, cookie := login(t, app, name, "/")
		id, _ := me(t, app, cookie)
		return id, cookie
	}
	_, global := session("global")
	bknID, bkn := session("bkn")
	srcID, src := session("src")
	workerID, worker := session("worker")
	specialistID, _ := session("specialist")

	const users = "/api/v1/admin/users"
	patch := func(target, body string, actor *http.Cookie) response {
		t.Helper()
		return send(t, app, "PATCH", users+"/"+target, body, actor)
	}
	appointment := func(campus string) string {
		return fmt.Sprintf(`{"roles":["CAMPUS_ADMINISTRATOR"],"adminCampusId":%q}`, campus)
	}
	patch(bknID, appointment(bangkhen), global).want(t, 200, "CAMPUS_ADMINISTRATOR")
	patch(srcID, appointment(sriracha), global).want(t, 200, "CAMPUS_ADMINISTRATOR")
	for _, path := range []string{"/api/v1/admin/analytics", "/api/v1/admin/audit-logs"} {
		send(t, app, "GET", path, "", global).want(t, 200, "")
		send(t, app, "GET", path+"?campusId="+sriracha, "", global).want(t, 200, "")
		send(t, app, "GET", path, "", bkn).want(t, 200, "")
		send(t, app, "GET", path+"?campusId="+sriracha, "", bkn).want(t, 403, "FORBIDDEN")
	}
	for _, actor := range []*http.Cookie{global, bkn, worker} {
		send(t, app, "GET", "/api/v1/campus/master-data", "", actor).want(t, 200, "campuses")
	}

	const campuses = "/api/v1/admin/campuses"
	const campusBody = `{"code":"TEST","nameTh":"วิทยาเขตทดสอบ","nameEn":"Test Campus","centerLat":13.85,"centerLng":100.56,"minLat":13.84,"maxLat":13.86,"minLng":100.55,"maxLng":100.57,"defaultZoom":15}`
	send(t, app, "GET", campuses, "", bkn).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", campuses, campusBody, bkn).want(t, 403, "FORBIDDEN")
	send(t, app, "PATCH", campuses+"/"+bangkhen, `{"defaultZoom":15}`, bkn).want(t, 403, "FORBIDDEN")
	send(t, app, "POST", campuses, campusBody, global).want(t, 201, "Test Campus")
	send(t, app, "GET", campuses+"?q=Test", "", global).want(t, 200, "Test Campus")

	send(t, app, "PATCH", "/api/v1/me/campus", fmt.Sprintf(`{"campusId":%q}`, sriracha), worker).want(t, 200, sriracha)
	send(t, app, "GET", users, "", bkn).want(t, 200, `"totalItems":0`)
	send(t, app, "GET", users+"?q=worker", "", bkn).want(t, 200, workerID)
	send(t, app, "GET", users+"?q=global", "", bkn).want(t, 200, `"totalItems":0`)
	send(t, app, "GET", users+"?campusId="+sriracha, "", bkn).want(t, 403, "FORBIDDEN")

	var dept struct{ ID, Name string }
	if err := db.DB(t.Context()).Table("departments").Select("id, name").Where("campus_id = ?", bangkhen).Order("id").Take(&dept).Error; err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{`{"reporter":false}`, `{"reviewer":true}`, `{"roles":["REPORTER"]}`,
		`{"roles":["REVIEWER"]}`, `{"roles":["DEPARTMENT_STAFF"]}`, `{"departmentId":null}`, `{"reviewerCampusId":null}`} {
		patch(workerID, body, global).want(t, 403, "FORBIDDEN")
	}
	for _, body := range []string{`{"isActive":false}`, `{"adminCampusId":null}`, `{"roles":["ADMINISTRATOR"]}`} {
		patch(workerID, body, bkn).want(t, 403, "FORBIDDEN")
	}
	patch(srcID, `{"reporter":true}`, bkn).want(t, 403, "FORBIDDEN")
	patch(workerID, fmt.Sprintf(`{"departmentId":%q}`, dept.ID), src).want(t, 403, "FORBIDDEN")
	patch(workerID, `{"reviewer":true}`, bkn).want(t, 200, fmt.Sprintf(`"reviewerCampusId":%q`, bangkhen))
	send(t, app, "GET", users, "", bkn).want(t, 200, workerID)
	patch(workerID, `{"reporter":true}`, src).want(t, 409, "OPERATIONAL_CAMPUS_CONFLICT")
	patch(workerID, fmt.Sprintf(`{"reporter":false,"departmentId":%q}`, dept.ID), bkn).want(t, 200, `"roles":["DEPARTMENT_STAFF","REVIEWER"]`)
	patch(workerID, `{"reviewer":false}`, bkn).want(t, 200, `"reviewerCampusId":null`)
	patch(workerID, `{"reviewer":true}`, src).want(t, 409, "OPERATIONAL_CAMPUS_CONFLICT")
	patch(workerID, `{"departmentId":null}`, bkn).want(t, 422, "VALIDATION_ERROR")
	patch(workerID, `{"reviewer":true}`, bkn).want(t, 200, fmt.Sprintf(`"reviewerCampusId":%q`, bangkhen))

	deptPath := "/api/v1/admin/departments/" + dept.ID
	send(t, app, "PATCH", deptPath, `{"isActive":false}`, bkn).want(t, 200, `"isActive":false`)
	patch(specialistID, fmt.Sprintf(`{"departmentId":%q}`, dept.ID), bkn).want(t, 422, "DEPARTMENT_UNAVAILABLE")
	send(t, app, "GET", users+"?q=worker", "", global).want(t, 200, `"departmentName":`+fmt.Sprintf("%q", dept.Name))

	patch(workerID, appointment(sriracha), global).want(t, 200, `"roles":["CAMPUS_ADMINISTRATOR"]`)
	type access struct {
		Roles                                         []string
		DepartmentID, ReviewerCampusID, AdminCampusID *string
	}
	var audit struct {
		Before access
		After  access
	}
	var raw []byte
	err := db.DB(t.Context()).Raw(`
		SELECT details FROM audit_logs WHERE entity_id = ? AND action = 'MANAGE_USER'
			AND details->'after'->'roles' = '["CAMPUS_ADMINISTRATOR"]'::jsonb`, workerID).Row().Scan(&raw)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &audit); err != nil {
		t.Fatal(err)
	}
	if strings.Join(audit.Before.Roles, ",") != "DEPARTMENT_STAFF,REVIEWER" ||
		audit.Before.DepartmentID == nil || *audit.Before.DepartmentID != dept.ID ||
		audit.Before.ReviewerCampusID == nil || *audit.Before.ReviewerCampusID != bangkhen ||
		audit.After.DepartmentID != nil || audit.After.ReviewerCampusID != nil ||
		audit.After.AdminCampusID == nil || *audit.After.AdminCampusID != sriracha {
		t.Fatalf("promotion did not audit the access transformation: %s", raw)
	}
	patch(workerID, `{"roles":["REPORTER"]}`, global).want(t, 200, `"adminCampusId":null`)
	patch(workerID, `{"roles":["ADMINISTRATOR"]}`, global).want(t, 200, `"roles":["ADMINISTRATOR"]`)
	patch(workerID, `{"roles":["REPORTER"]}`, global).want(t, 200, `"roles":["REPORTER"]`)
	patch(workerID, `{"isActive":false}`, global).want(t, 200, `"isActive":false`)
	patch(workerID, `{"reporter":true}`, bkn).want(t, 403, "FORBIDDEN")
	send(t, app, "GET", users+"?q=worker", "", bkn).want(t, 200, `"totalItems":0`)
	patch(workerID, `{"isActive":true}`, global).want(t, 200, `"isActive":true`)

	patch(specialistID, `{"reviewer":true,"reporter":false}`, src).want(t, 200, `"roles":["REVIEWER"]`)
	patch(specialistID, `{"roles":["ADMINISTRATOR"]}`, global).want(t, 200, `"reviewerCampusId":null`)
}

func TestCampusAdminUserDomainPostgres(t *testing.T) {
	const campus = "b5500000-0000-4000-8000-000000000001"
	const users = "/api/v1/admin/users"
	db := testDatabase(t)
	settings := config.Auth{
		AppBaseURL: "http://localhost:3000", GoogleAllowedDomain: "*", BootstrapAdminEmails: []string{"global@ku.th"},
	}
	dev := account("worker@gmail.com", "worker")
	dev.HostedDomain = ""
	mock := provider{accounts: map[string]identity.ExternalIdentity{
		"global":   account("global@ku.th", "global"),
		"campus":   account("campus@ku.th", "campus"),
		"worker":   dev,
		"promoted": account("promoted@ku.th", "promoted"),
	}}
	app := platform.NewServer(nil, nil)
	registerIdentity(app, db, settings, mock, time.Now)
	_, global := login(t, app, "global", "/")
	_, campusAdmin := login(t, app, "campus", "/")
	_, worker := login(t, app, "worker", "/")
	_, promoted := login(t, app, "promoted", "/")
	adminID, _ := me(t, app, campusAdmin)
	workerID, _ := me(t, app, worker)
	promotedID, _ := me(t, app, promoted)
	for _, cookie := range []*http.Cookie{campusAdmin, worker, promoted} {
		send(t, app, "PATCH", "/api/v1/me/campus", fmt.Sprintf(`{"campusId":%q}`, campus), cookie).want(t, 200, campus)
	}
	send(t, app, "PATCH", users+"/"+adminID, fmt.Sprintf(`{"roles":["CAMPUS_ADMINISTRATOR"],"adminCampusId":%q}`, campus), global).
		want(t, 200, `"roles":["CAMPUS_ADMINISTRATOR"]`)
	send(t, app, "PATCH", users+"/"+promotedID, `{"roles":["ADMINISTRATOR"]}`, global).want(t, 200, `"roles":["ADMINISTRATOR"]`)

	list := send(t, app, "GET", users, "", campusAdmin)
	list.want(t, 200, `"totalItems":1`)
	list.want(t, 200, workerID)
	send(t, app, "GET", users+"?q=promoted", "", campusAdmin).want(t, 200, `"totalItems":0`)
	send(t, app, "GET", users+"?q=worker%40gmail.com", "", campusAdmin).want(t, 200, workerID)

	var departmentID string
	if err := db.DB(t.Context()).Table("departments").Select("id").Where("campus_id = ? AND is_active", campus).
		Order("id").Limit(1).Scan(&departmentID).Error; err != nil || departmentID == "" {
		t.Fatalf("find active department: id=%q, error=%v", departmentID, err)
	}
	updated := send(t, app, "PATCH", users+"/"+workerID,
		fmt.Sprintf(`{"reporter":true,"reviewer":true,"departmentId":%q}`, departmentID), campusAdmin)
	updated.want(t, 200, `"roles":["DEPARTMENT_STAFF","REPORTER","REVIEWER"]`)
	updated.want(t, 200, fmt.Sprintf(`"reviewerCampusId":%q`, campus))
	updated.want(t, 200, fmt.Sprintf(`"departmentId":%q`, departmentID))

	// Reuse the provisioned account after restoring the production domain policy.
	settings.GoogleAllowedDomain = "ku.th"
	restricted := platform.NewServer(nil, nil)
	registerIdentity(restricted, db, settings, mock, time.Now)
	_, campusAdmin = login(t, restricted, "campus", "/")
	for _, path := range []string{users, users + "?q=worker"} {
		send(t, restricted, "GET", path, "", campusAdmin).want(t, 200, `"totalItems":0`)
	}
	send(t, restricted, "PATCH", users+"/"+workerID, `{"reporter":false}`, campusAdmin).want(t, 403, "FORBIDDEN")
}
