package templates

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

func TestEventLayouts(t *testing.T) {
	for _, tc := range []struct {
		name                                          string
		event                                         domain.EventType
		fragment, role, statusLabel, expected, accent string
		initial                                       bool
	}{
		{name: "new ticket", event: domain.ConfirmedNew, statusLabel: "กำลังดำเนินการ", expected: "เปิดเป็นเรื่องใหม่"},
		{name: "existing ticket", event: domain.ConfirmedExisting, statusLabel: "กำลังดำเนินการ", expected: "เรื่องที่กำลังดำเนินการอยู่แล้ว"},
		{name: "rejection", event: domain.ReportRejected, statusLabel: "ไม่ผ่านการตรวจสอบ", expected: "เหตุผลประกอบการพิจารณา", accent: "#991B1B"},
		{name: "reporter reply", event: domain.WaitingInformation, fragment: "#thread", role: "REPORTER", statusLabel: "รอข้อมูลเพิ่มเติม", expected: "ผู้แจ้งปัญหา", accent: "#92400E"},
		{name: "legacy reviewer fallback", event: domain.WaitingInformation, fragment: "#thread", role: "REVIEWER", statusLabel: "รอข้อมูลเพิ่มเติม", expected: "ผู้ดูแลเรื่อง", accent: "#1D4ED8", initial: true},
		{name: "staff reply", event: domain.WaitingInformation, fragment: "#thread", role: "DEPARTMENT_STAFF", statusLabel: "รอข้อมูลเพิ่มเติม", expected: "Maintenance เปิดช่องทางสนทนาส่วนตัว", accent: "#006B54"},
		{name: "progress", event: domain.DepartmentAction, statusLabel: "กำลังดำเนินการ", expected: "รายละเอียดการดำเนินงาน", accent: "#006B54"},
		{name: "resolution", event: domain.Resolved, fragment: "#feedback", statusLabel: "แก้ไขเสร็จแล้ว", expected: "ความพึงพอใจโดยรวม", accent: "#006B54"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const base = "https://ku.example"
			const ticketNumber = "TKT-2026-00001"
			const reportNumber = "RPT-2026-00001"
			reference := ticketNumber
			preview := base + "/tickets/" + ticketNumber
			if tc.event == domain.ReportRejected {
				reference = reportNumber
				preview = base + "/my-reports"
			}
			const malicious = "<script>\n& test"
			const date = "2026-11-30T05:00:00Z"
			fields := map[string]any{
				"baseURL": base, "ctaURL": preview + tc.fragment, "reportNumber": reportNumber,
				"ticketNumber": ticketNumber, "ticketTitle": malicious, "reportTitle": malicious,
				"status": "IN_PROGRESS", "severity": "HIGH", "category": "Electrical", "location": "Gate",
				"campusName": "วิทยาเขตศรีราชา", "departments": []string{"Maintenance", "Campus Operations"}, "role": tc.role, "username": "public_name",
				"excerpt": "PRIVATE_EXCERPT", "reason": malicious, "resolutionSummary": malicious,
				"departmentName": "Maintenance", "activityAt": date, "activitySummary": malicious,
				"completionNotes": []map[string]string{{"name": "Maintenance", "note": malicious}},
				"submittedAt":     date, "reviewedAt": date, "messageAt": date, "resolvedAt": date, "initialRequest": tc.initial,
				"realName": "PRIVATE_NAME", "email": "PRIVATE_EMAIL", "studentId": "PRIVATE_ID",
				"preheader": "PRIVATE_PREHEADER", "heading": "PRIVATE_HEADING", "secondaryURL": "https://private.example/unsafe",
			}
			if tc.role == "DEPARTMENT_STAFF" {
				fields["authorDepartment"] = "Maintenance"
			}
			plain, rich := renderFixture(t, tc.event, preview, fields)
			for _, item := range []string{"KU Spot", "Kasetsart University", "วิทยาเขตศรีราชา", preview + tc.fragment, tc.expected, tc.statusLabel} {
				if !strings.Contains(plain, item) || !strings.Contains(rich, item) {
					t.Errorf("missing %q in one or both formats", item)
				}
			}
			for _, forbidden := range []string{"PRIVATE_", "private.example", "ZgotmplZ", "DEPARTMENT_ACTION", "WAITING_INFORMATION", "IN_PROGRESS", "REPORT_REJECTED", ">HIGH<", ">RESOLVED<", ">REJECTED<"} {
				if strings.Contains(plain+rich, forbidden) {
					t.Errorf("unexpected literal %q", forbidden)
				}
			}
			if !strings.Contains(rich, "max-width:580px") || !strings.Contains(rich, "width=\"580\"") ||
				!strings.Contains(rich, `<h1 style=`) || !strings.Contains(plain, "----------------------------------------") {
				t.Error("missing shared frame")
			}
			_, prefix, found := strings.Cut(rich, "<body")
			if !found {
				t.Fatal("missing body")
			}
			preheader, _, _ := strings.Cut(prefix, "</div>")
			if !strings.Contains(preheader, reference) || strings.Count(preheader, "&#847;&zwnj;&nbsp;") < 20 ||
				strings.Contains(preheader, "script") || strings.Contains(preheader, "public_name") {
				t.Errorf("unexpected preheader %q", preheader)
			}
			if strings.Contains(rich, "<script>") || !strings.Contains(rich, "&lt;script&gt;") || !strings.Contains(plain, malicious) {
				t.Error("multiline content did not escape safely")
			}
			if strings.Count(rich, ">"+tc.statusLabel+"</span>") != 1 {
				t.Error("expected a single visible status pill")
			}
			switch tc.event {
			case domain.ConfirmedNew, domain.ConfirmedExisting:
				if !strings.Contains(plain, "ความรุนแรง: สูง") || !strings.Contains(rich, ">ความรุนแรง: สูง</span>") ||
					!strings.Contains(rich, ">Maintenance</span>") || !strings.Contains(rich, ">Campus Operations</span>") {
					t.Error("missing category detail or individual department tags")
				}
			case domain.WaitingInformation:
				if !strings.Contains(plain+rich, "30 พ.ย. 2569, 12:00 น.") || strings.Contains(plain+rich, "public_name") {
					t.Error("legacy thread is missing metadata or leaked the username")
				}
			default:
				if !strings.Contains(rich, "&lt;script&gt;<br>&amp; test") || !strings.Contains(rich, "30 พ.ย. 2569, 12:00 น.") ||
					!strings.Contains(plain, "30 พ.ย. 2569, 12:00 น.") {
					t.Error("missing escaped multiline content or localized date")
				}
			}
			if tc.role != "" {
				wantHeading := "ขอข้อมูลเพิ่มเติม"
				if !strings.Contains(rich, ">"+wantHeading+"</h1>") {
					t.Error("wrong thread heading")
				}
			}
			footer := strings.Index(rich, "หากปุ่มด้านบนไม่ทำงาน")
			if footer == -1 || strings.Contains(rich[:footer], ">"+preview+tc.fragment+"</a>") ||
				!strings.Contains(rich[footer:], ">"+preview+tc.fragment+"</a>") {
				t.Error("expected the visible fallback URL in the footer")
			}
			if strings.Contains(rich, "ดูรายละเอียดเรื่อง →") != (tc.event == domain.Resolved) {
				t.Error("unexpected secondary Ticket action")
			}
			if tc.event == domain.Resolved && strings.Count(rich, "สรุปผลการดำเนินงาน") != 1 {
				t.Error("expected a single HTML resolution summary without evidence")
			}
		})
	}
}

func TestThaiBadgeLabels(t *testing.T) {
	for _, tc := range []struct{ key, want, border string }{
		{"CONFIRMED", "ยืนยันแล้ว", "#A7F3D0"},
		{"IN_PROGRESS", "กำลังดำเนินการ", "#BFDBFE"},
		{"WAITING_INFORMATION", "รอข้อมูลเพิ่มเติม", "#FDE68A"},
		{"RESOLVED", "แก้ไขเสร็จแล้ว", "#99F6E4"},
		{"REJECTED", "ไม่ผ่านการตรวจสอบ", "#FECACA"},
		{"LOW", "ความรุนแรง: ต่ำ", "#CBD5E1"},
		{"MEDIUM", "ความรุนแรง: ปานกลาง", "#FCD34D"},
		{"HIGH", "ความรุนแรง: สูง", "#FDBA74"},
		{"CRITICAL", "ความรุนแรง: วิกฤต", "#FCA5A5"},
	} {
		t.Run(tc.key, func(t *testing.T) {
			var output strings.Builder
			if err := htmlLayout.ExecuteTemplate(&output, "badge", tc.key); err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(output.String(), ">"+tc.want+"</span>") || !strings.Contains(output.String(), tc.border) {
				t.Errorf("unexpected badge: %s", &output)
			}
		})
	}
}

func TestThaiDateBangkokRollover(t *testing.T) {
	at := time.Date(2026, time.December, 31, 17, 5, 0, 0, time.UTC)
	if got := thaiDate(at); got != "1 ม.ค. 2570, 00:05 น." {
		t.Fatalf("unexpected Bangkok date: %s", got)
	}
	if got := thaiDate(time.Time{}); got != "" {
		t.Fatalf("unexpected date for zero time: %s", got)
	}
}

func TestLegacyAndUnsafeLinks(t *testing.T) {
	const preview = "https://ku.example/tickets/1"
	plain, rich, err := Render(domain.ConfirmedNew, "[KU Spot] Visible", preview, []byte("{}"))
	if err != nil || !strings.Contains(plain, "Visible") || !strings.Contains(rich, ">Visible</h1>") ||
		!strings.Contains(rich, preview) || !strings.Contains(rich, "max-width:580px") {
		t.Fatalf("legacy render failed: %v", err)
	}
	for _, unsafe := range []string{"javascript:alert(1)", "//ku.example/other", "https://user@ku.example/path"} {
		if _, _, err := Render(domain.ConfirmedNew, "Test", unsafe, []byte("{}")); err == nil {
			t.Errorf("unsafe legacy URL accepted: %s", unsafe)
		}
	}
	unsafeCTA := []byte(`{"baseURL":"https://ku.example","ctaURL":"javascript:alert(1)","reportNumber":"RPT-1","reason":"test"}`)
	if _, _, err := Render(domain.ReportRejected, "Test", preview, unsafeCTA); err == nil {
		t.Error("unsafe snapshot CTA accepted")
	}
}

func renderFixture(t *testing.T, event domain.EventType, preview string, fields map[string]any) (string, string) {
	t.Helper()
	payload, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	plain, rich, err := Render(event, "[KU Spot] ทดสอบ", preview, payload)
	if err != nil {
		t.Fatal(err)
	}
	return plain, rich
}

func TestResolutionGalleryMixesInlineImagesAndPreviewLinks(t *testing.T) {
	const base = "https://ku.example"
	const ticket = "TKT-2026-00001"
	const first = "4e3b0000-0000-0000-0000-000000000001"
	const second = "4e3b0000-0000-0000-0000-000000000002"
	const route = "/api/v1/media/activity-images/"
	const cid = "evidence-" + first + "@ku-spot.local"
	link := base + "/tickets/" + ticket
	images := []domain.EvidenceImage{
		{ID: first, PreviewURL: route + first, DepartmentName: "Electrical"},
		{ID: second, PreviewURL: route + second, DepartmentName: "Facilities <b>night</b>"},
	}
	fields := map[string]any{
		"baseURL": base, "ctaURL": link + "#feedback", "ticketNumber": ticket,
		"resolvedAt": "2026-12-01T12:00:00Z", "evidenceImages": images,
	}
	raw, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	plain, rich, err := RenderWithImages(domain.Resolved, "Resolution", link, raw, map[string]string{
		first: cid, second: "javascript:invalid",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rich, `src="cid:`+cid+`"`) || !strings.Contains(rich, "เปิดดูรูปภาพประกอบ #2") ||
		strings.Contains(rich, "javascript:") || strings.Contains(rich, "ZgotmplZ") ||
		!strings.Contains(plain, "Electrical · "+base+route+first) || !strings.Contains(plain, "Facilities <b>night</b> · "+base+route+second) ||
		!strings.Contains(rich, "Facilities &lt;b&gt;night&lt;/b&gt;") || strings.Contains(rich, "Facilities <b>night</b>") ||
		!strings.Contains(plain, "รูปภาพประกอบการแก้ไข (2 รูป)") {
		t.Fatal("incorrect resolution gallery")
	}
	const summaryHeading = "สรุปผลการดำเนินงาน"
	if strings.Count(rich, summaryHeading) != 1 || strings.Count(plain, summaryHeading) != 1 {
		t.Fatal("expected a single resolution summary in each format")
	}
	heading := strings.Index(rich, "รูปภาพประกอบการแก้ไข")
	if heading <= strings.Index(rich, summaryHeading) ||
		heading >= strings.Index(rich, "ร่วมประเมินความพึงพอใจการแก้ไข") {
		t.Fatal("gallery should sit between the resolution summary and feedback")
	}
	images[1].PreviewURL = "//external.example/image.png"
	raw, err = json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := Render(domain.Resolved, "Resolution", link, raw); err == nil {
		t.Fatal("accepted an unsafe reference from the snapshot")
	}
}

func TestReportReassignedLayout(t *testing.T) {
	const link = "https://ku.example/tickets/TKT-2026-00002"
	payload, err := json.Marshal(map[string]string{
		"baseURL": "https://ku.example", "ctaURL": link,
		"reportNumber": "RPT-2026-00003", "previousTicketNumber": "TKT-2026-00001",
		"ticketNumber": "TKT-2026-00002", "ticketTitle": "<script>Campus lamp</script>",
		"email": "private@ku.th", "realName": "Private person", "threadMessage": "Private thread",
	})
	if err != nil {
		t.Fatal(err)
	}
	plain, rich, err := Render(domain.EventReportReassigned, "[KU Spot] ย้ายรายงาน", link, payload)
	if err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{plain, rich} {
		for _, value := range []string{"RPT-2026-00003", "TKT-2026-00001", "TKT-2026-00002", "Campus lamp", link} {
			if !strings.Contains(body, value) {
				t.Fatalf("missing %q in reassignment email", value)
			}
		}
		for _, value := range []string{"private@ku.th", "Private person", "Private thread"} {
			if strings.Contains(body, value) {
				t.Fatalf("private value %q leaked in reassignment email", value)
			}
		}
	}
	if strings.Contains(rich, "<script>") || !strings.Contains(rich, "&lt;script&gt;") {
		t.Fatal("HTML did not escape the title")
	}
}
