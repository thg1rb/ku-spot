package bootstrap

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type departmentAnalyticsSnapshot struct {
	Period       string
	DepartmentID string
	Summary      struct {
		TicketCount, ActiveCount, ResolvedCount, ReportCount, AffectedUserCount int
		PendingMyDepartmentCount, WaitingOtherDepartmentsCount                  int
	}
	TimeMetrics struct {
		AvgResolutionTimeMs, AvgTotalLeadTimeMs, AvgAgingMs, AvgDepartmentCompletionTimeMs *float64
	}
	Trend []struct {
		BucketStart                   string
		ConfirmedCount, ResolvedCount int
	}
	Breakdowns struct {
		Statuses []struct {
			Status string
			Count  int
		}
		Severities []struct {
			Severity                          string
			Count, ActiveCount, ResolvedCount int
		}
		Categories []struct {
			ID, Name                 string
			TicketCount, ReportCount int
		}
		Locations []struct {
			ID, Name    string
			ReportCount int
		}
	}
	Tickets []struct {
		ID, CategoryName, LocationName          string
		ConfirmedReportCount, AffectedUserCount int
		MyDepartmentCompleted                   bool
		AgingMs, ResolutionTimeMs               *float64
	}
}

func TestDepartmentAnalyticsPostgres(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	app := platform.NewServer(nil, nil)
	when := time.Now().UTC().Truncate(time.Second)
	accounts := map[string]identity.ExternalIdentity{}
	for _, name := range []string{"reporter", "staff", "reviewer", "campus-admin", "admin", "other-staff"} {
		accounts[name] = account(name+"@ku.th", name)
	}
	auth, _, _, _ := registerIdentity(app, db, config.Auth{
		AppBaseURL: "http://localhost:3000", BootstrapAdminEmails: []string{"admin@ku.th"},
	}, provider{accounts: accounts}, func() time.Time { return when })
	analyticsHTTP.Register(app.Group("/api/v1"), analytics.Service{Store: analyticsDB.Repository{DB: db}}, auth)

	cookies := map[string]*http.Cookie{}
	ids := map[string]string{}
	for name := range accounts {
		_, cookies[name] = login(t, app, name, "/")
		ids[name], _ = me(t, app, cookies[name])
	}
	query := func(dest any, sql string) {
		t.Helper()
		if err := db.DB(ctx).Raw(sql).Scan(dest).Error; err != nil {
			t.Fatal(err)
		}
	}
	execute := func(sql string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}

	var campus, category, location string
	var departments []string
	query(&campus, "SELECT id FROM campuses WHERE code='BKN'")
	query(&category, "SELECT id FROM categories ORDER BY id LIMIT 1")
	query(&location, "SELECT l.id FROM campus_locations l JOIN campuses c ON c.id=l.campus_id WHERE c.code='BKN' LIMIT 1")
	execute(`INSERT INTO campus_locations(id,campus_id,name,type,lat,lng,is_active)
 VALUES (?,?,'Disabled Unused Location','BUILDING',13.85,100.56,false)`, uuid.NewString(), campus)
	query(&departments, "SELECT d.id FROM departments d JOIN campuses c ON c.id=d.campus_id WHERE c.code='BKN' ORDER BY d.id LIMIT 2")
	for actor, department := range map[string]string{"staff": departments[0], "other-staff": departments[1]} {
		send(t, app, "PATCH", "/api/v1/admin/users/"+ids[actor],
			fmt.Sprintf(`{"departmentId":%q,"roles":["REPORTER","DEPARTMENT_STAFF"]}`, department),
			cookies["admin"]).want(t, 200, "DEPARTMENT_STAFF")
	}
	send(t, app, "PATCH", "/api/v1/admin/users/"+ids["campus-admin"],
		fmt.Sprintf(`{"adminCampusId":%q,"roles":["CAMPUS_ADMINISTRATOR"]}`, campus),
		cookies["admin"]).want(t, 200, "CAMPUS_ADMINISTRATOR")

	makeTicket := func(n int, confirmed time.Time, severity string, resolved *time.Time) string {
		t.Helper()
		id := uuid.NewString()
		status := "CONFIRMED"
		if resolved != nil {
			status = "RESOLVED"
		}
		execute(`INSERT INTO tickets(id,ticket_number,title,summary,status,severity,category_id,location_name,lat,lng,
 confirmed_by,confirmed_at,resolved_at,safety_risk,operational_impact,affected_scope,urgency,risk_score,severity_policy_snapshot)
 VALUES (?,?,'Lighting','Gate',?,?,?,'Main Gate',13.85,100.56,?,?,?,2,2,2,2,2,
 '{"weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},"thresholds":{"medium":0.8,"high":1.6,"critical":2.35},"safetyOverride":true}')`,
			id, fmt.Sprintf("TKT-2026-%05d", n), status, severity, category, ids["reviewer"], confirmed, resolved)
		return id
	}
	assign := func(ticket, department string, completed *time.Time) {
		t.Helper()
		var completedBy *string
		if completed != nil {
			staff := ids["staff"]
			completedBy = &staff
		}
		execute(`INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by,is_completed,completed_at,completed_by)
 VALUES (?,?,?,?,?,?)`, ticket, department, ids["reviewer"], completed != nil, completed, completedBy)
	}
	day := 24 * time.Hour
	waitAt, fixedAt := when.Add(-2*day), when.Add(-3*day)
	waitDone, fixedDone := waitAt.Add(5*time.Hour), fixedAt.Add(time.Hour)
	fixedResolution, olderResolution := fixedAt.Add(2*time.Hour), when.Add(-2*day)
	pending := makeTicket(1, when.Add(-day), "CRITICAL", nil)
	waiting := makeTicket(2, waitAt, "HIGH", nil)
	fixed := makeTicket(3, fixedAt, "HIGH", &fixedResolution)
	older := makeTicket(4, when.Add(-10*day), "MEDIUM", &olderResolution)
	oldest := makeTicket(5, when.Add(-45*day), "LOW", nil)
	other := makeTicket(6, when.Add(-day), "CRITICAL", nil)
	assign(pending, departments[0], nil)
	assign(waiting, departments[0], &waitDone)
	assign(waiting, departments[1], nil)
	assign(fixed, departments[0], &fixedDone)
	assign(older, departments[0], &olderResolution)
	assign(oldest, departments[0], nil)
	assign(other, departments[1], nil)
	for index, reportLocation := range []any{nil, location} {
		execute(`INSERT INTO reports(report_number,reporter_id,status,title,description,location_name,location_id,
 lat,lng,submitted_at,reviewed_at,reviewed_by,ticket_id)
 VALUES (?,?,'CONFIRMED','Lighting','Main Gate','Main Gate',?,13.85,100.56,?,?,?,?)`,
			fmt.Sprintf("RPT-2026-%05d", index+1), ids["reporter"], reportLocation,
			fixedAt.Add(-time.Duration(index+1)*time.Hour), fixedAt, ids["reviewer"], fixed)
	}
	for _, ticket := range []string{pending, fixed} {
		execute("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES (?,?)", ticket, ids["reporter"])
	}

	const endpoint = "/api/v1/department/analytics"
	send(t, app, "GET", endpoint, "").want(t, 401, "UNAUTHENTICATED")
	send(t, app, "GET", endpoint, "", cookies["reporter"]).want(t, 403, "FORBIDDEN")
	for _, role := range []string{"admin", "campus-admin"} {
		send(t, app, "GET", endpoint, "", cookies[role]).want(t, 403, "ADMIN_NON_OPERATIONAL")
	}
	send(t, app, "GET", endpoint+"?period=14d", "", cookies["staff"]).want(t, 400, "INVALID_REQUEST")
	foreign := send(t, app, "GET", endpoint+"?period=7d&departmentId="+departments[0], "", cookies["other-staff"])
	foreign.want(t, 200, departments[1])
	var foreignSnapshot departmentAnalyticsSnapshot
	if err := json.Unmarshal(foreign.body, &foreignSnapshot); err != nil {
		t.Fatal(err)
	}
	if foreignSnapshot.DepartmentID != departments[1] ||
		foreignSnapshot.Summary.PendingMyDepartmentCount != 2 ||
		foreignSnapshot.Summary.WaitingOtherDepartmentsCount != 0 ||
		foreignSnapshot.TimeMetrics.AvgDepartmentCompletionTimeMs != nil ||
		foreignSnapshot.TimeMetrics.AvgResolutionTimeMs != nil ||
		foreignSnapshot.Breakdowns.Locations == nil ||
		len(foreignSnapshot.Breakdowns.Locations) != 0 ||
		!strings.Contains(string(foreign.body), `"locations":[]`) {
		t.Fatalf("unexpected snapshot for co-assigned department: %s", foreign.body)
	}

	for _, test := range []struct {
		name, query, period      string
		tickets, resolved, trend int
	}{
		{name: "default", period: "all", tickets: 5, resolved: 2, trend: 2},
		{name: "seven days", query: "?period=7d", period: "7d", tickets: 3, resolved: 1, trend: 2},
		{name: "thirty days", query: "?period=30d", period: "30d", tickets: 4, resolved: 2, trend: 2},
	} {
		t.Run(test.name, func(t *testing.T) {
			res := send(t, app, "GET", endpoint+test.query, "", cookies["staff"])
			res.want(t, 200, departments[0])
			var snapshot departmentAnalyticsSnapshot
			if err := json.Unmarshal(res.body, &snapshot); err != nil {
				t.Fatal(err)
			}
			for _, private := range []string{other, ids["reporter"], "reporter@", "realName", "threadMessages"} {
				if strings.Contains(string(res.body), private) {
					t.Fatalf("unexpected private or out-of-scope field: %s", res.body)
				}
			}
			s := snapshot.Summary
			if snapshot.Period != test.period || len(snapshot.Tickets) != test.tickets ||
				s.TicketCount != test.tickets || s.ResolvedCount != test.resolved ||
				s.ActiveCount != test.tickets-test.resolved || s.WaitingOtherDepartmentsCount != 1 ||
				s.PendingMyDepartmentCount != s.ActiveCount-1 || s.ReportCount != 2 || s.AffectedUserCount != 2 {
				t.Fatalf("unexpected department snapshot: %s", res.body)
			}
			var confirmed, resolved int
			for index, point := range snapshot.Trend {
				start, err := time.Parse(time.DateOnly, point.BucketStart)
				if err != nil {
					t.Fatal(err)
				}
				if index > 0 {
					step := start.AddDate(0, 0, -1)
					if test.period == "all" {
						step = start.AddDate(0, -1, 0)
					}
					if step.Format(time.DateOnly) != snapshot.Trend[index-1].BucketStart {
						t.Fatalf("trend has a gap: %+v", snapshot.Trend)
					}
				}
				confirmed += point.ConfirmedCount
				resolved += point.ResolvedCount
			}
			if confirmed != test.tickets || resolved != test.trend {
				t.Fatalf("unexpected trend: %+v", snapshot.Trend)
			}
			if test.period == "7d" {
				assertRecentDepartmentAnalytics(t, snapshot, fixed, location)
			}
		})
	}

	t.Run("retains disabled location with historical reports", func(t *testing.T) {
		execute("UPDATE campus_locations SET is_active=false WHERE id=?", location)
		res := send(t, app, "GET", endpoint+"?period=7d", "", cookies["staff"])
		res.want(t, 200, departments[0])
		var snapshot departmentAnalyticsSnapshot
		if err := json.Unmarshal(res.body, &snapshot); err != nil {
			t.Fatal(err)
		}
		assertRecentDepartmentAnalytics(t, snapshot, fixed, location)
	})
}

func assertRecentDepartmentAnalytics(t *testing.T, snapshot departmentAnalyticsSnapshot, fixed, location string) {
	t.Helper()
	hour := float64(time.Hour.Milliseconds())
	m := snapshot.TimeMetrics
	if m.AvgResolutionTimeMs == nil || *m.AvgResolutionTimeMs != 2*hour ||
		m.AvgTotalLeadTimeMs == nil || *m.AvgTotalLeadTimeMs != 4*hour ||
		m.AvgDepartmentCompletionTimeMs == nil || *m.AvgDepartmentCompletionTimeMs != 3*hour ||
		m.AvgAgingMs == nil || math.Abs(*m.AvgAgingMs-36*hour) > 0.1*hour {
		t.Fatalf("unexpected time metrics: %+v", snapshot)
	}
	b := snapshot.Breakdowns
	if len(b.Statuses) != 4 || b.Statuses[0].Count != 2 || b.Statuses[3].Count != 1 ||
		len(b.Severities) != 4 || b.Severities[0].Severity != "CRITICAL" || b.Severities[0].ActiveCount != 1 ||
		b.Severities[1].Count != 2 || b.Severities[1].ActiveCount != 1 || b.Severities[1].ResolvedCount != 1 ||
		len(b.Categories) != 1 || b.Categories[0].TicketCount != 3 || b.Categories[0].ReportCount != 2 {
		t.Fatalf("unexpected breakdowns: %+v", b)
	}
	if len(b.Locations) != 2 {
		t.Fatalf("expected only locations with confirmed reports, got: %+v", b.Locations)
	}
	for _, target := range []string{location, "unlisted"} {
		found := false
		for _, row := range b.Locations {
			if row.ID == target && row.ReportCount == 1 {
				found = true
			}
		}
		if !found {
			t.Fatalf("missing location count for %s: %+v", target, b.Locations)
		}
	}
	for _, ticket := range snapshot.Tickets {
		if ticket.ID == fixed {
			if ticket.AgingMs != nil || ticket.ResolutionTimeMs == nil || *ticket.ResolutionTimeMs != 2*hour ||
				ticket.ConfirmedReportCount != 2 || ticket.AffectedUserCount != 1 ||
				!ticket.MyDepartmentCompleted || ticket.CategoryName == "" || ticket.LocationName != "Main Gate" {
				t.Fatalf("unexpected resolved ticket: %+v", ticket)
			}
		} else if ticket.AgingMs == nil || ticket.ResolutionTimeMs != nil {
			t.Fatalf("unexpected active ticket: %+v", ticket)
		}
	}
}
