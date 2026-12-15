package templates

import (
	"bytes"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"net/url"
	"regexp"

	"github.com/google/uuid"
	"strings"
	texttemplate "text/template"
	"time"
	_ "time/tzdata" // Supply Asia/Bangkok data when the runtime image has no zoneinfo.

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

//go:embed *.tmpl
var files embed.FS

var bangkok, _ = time.LoadLocation("Asia/Bangkok")

var threadRoleLabels = map[string]string{
	"REPORTER":         "ผู้แจ้งปัญหา",
	"DEPARTMENT_STAFF": "หน่วยงานที่รับผิดชอบ",
}

var badges = map[string]struct{ label, ink, surface, border string }{
	"CONFIRMED":           {"ยืนยันแล้ว", "#065F46", "#ECFDF5", "#A7F3D0"},
	"IN_PROGRESS":         {"กำลังดำเนินการ", "#1D4ED8", "#EFF6FF", "#BFDBFE"},
	"WAITING_INFORMATION": {"รอข้อมูลเพิ่มเติม", "#92400E", "#FFFBEB", "#FDE68A"},
	"RESOLVED":            {"แก้ไขเสร็จแล้ว", "#115E59", "#F0FDFA", "#99F6E4"},
	"REJECTED":            {"ไม่ผ่านการตรวจสอบ", "#991B1B", "#FEF2F2", "#FECACA"},
	"LOW":                 {"ความรุนแรง: ต่ำ", "#475569", "#F1F5F9", "#CBD5E1"},
	"MEDIUM":              {"ความรุนแรง: ปานกลาง", "#92400E", "#FEF3C7", "#FCD34D"},
	"HIGH":                {"ความรุนแรง: สูง", "#9A3412", "#FFEDD5", "#FDBA74"},
	"CRITICAL":            {"ความรุนแรง: วิกฤต", "#991B1B", "#FEE2E2", "#FCA5A5"},
}

var thaiMonths = [...]string{"ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."}

func thaiDate(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	local := t.In(bangkok)
	year, month, day := local.Date()
	return fmt.Sprintf("%d %s %d, %s น.", day, thaiMonths[month-1], year+543, local.Format("15:04"))
}

var commonFunctions = map[string]any{
	"date":  thaiDate,
	"label": func(key string) string { return badges[key].label },
	"names": func(names []string) string { return strings.Join(names, " · ") },
}

var evidenceCIDPattern = regexp.MustCompile(`^evidence-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@ku-spot\.local$`)

var htmlLayout = template.Must(template.New("email.html.tmpl").Funcs(commonFunctions).Funcs(template.FuncMap{
	"cidSrc": func(cid string) template.URL {
		if evidenceCIDPattern.MatchString(cid) {
			return template.URL("cid:" + cid) //nolint:gosec // G203: the pattern allows only canonical evidence content IDs.
		}
		return ""
	},
	// html/template removes literal HTML comments. These fixed comments support Word-based Outlook.
	"outlookOpen": func() template.HTML {
		return `<!--[if mso]><table role="presentation" width="580" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->`
	},
	"outlookClose": func() template.HTML {
		return `<!--[if mso]></td></tr></table><![endif]-->`
	},
	"meta": func(label, value string) struct{ Label, Value string } {
		return struct{ Label, Value string }{Label: label, Value: value}
	},
	"lines": func(value string) []string {
		return strings.Split(strings.ReplaceAll(strings.ReplaceAll(value, "\r\n", "\n"), "\r", "\n"), "\n")
	},
	"badgeStyle": func(key string) template.CSS {
		color := badges[key]
		// Only static palette values enter CSS contexts.
		return template.CSS("color:" + color.ink + ";background-color:" + color.surface + ";border:1px solid " + color.border) //nolint:gosec // G203: all CSS values come from the static badge palette.
	},
}).ParseFS(files, "email.html.tmpl"))

var textLayout = texttemplate.Must(texttemplate.New("email.txt.tmpl").
	Funcs(commonFunctions).ParseFS(files, "email.txt.tmpl"))

type snapshot struct {
	CampusName                                               string
	PreviousTicketNumber                                     string
	BaseURL, CTAURL                                          string
	Status, Severity, Category, Location                     string
	TicketNumber, TicketTitle, ReportNumber, ReportTitle     string
	Role, AuthorDepartment, Reason, ResolutionSummary        string
	SubmittedAt, ReviewedAt, MessageAt, OpenedAt, ResolvedAt time.Time
	Departments                                              []string
	CompletionNotes                                          []struct{ Name, Note string }
	DepartmentName, ActivitySummary                          string
	ActivityAt                                               time.Time
	EvidenceImages                                           []domain.EvidenceImage `json:"evidenceImages"`
}

type view struct {
	Reassignment bool
	snapshot
	SecondaryURL, Heading, CTA, Reference, Preheader, Lead string
	Confirmation, Rejection, Thread, Progress, Resolution  bool
	ThreadOpener                                           string
	Images                                                 []evidenceView
	ImageHeading                                           string
}

type evidenceView struct {
	FullURL, CID, DepartmentName string
	Number                       int
}

func Render(event domain.EventType, subject, preview string, payload []byte) (string, string, error) {
	return RenderWithImages(event, subject, preview, payload, nil)
}

func RenderWithImages(event domain.EventType, subject, preview string, payload []byte, inlineCIDs map[string]string) (string, string, error) {
	var data view
	if err := json.Unmarshal(payload, &data.snapshot); err != nil {
		return "", "", err
	}
	data.Heading = strings.TrimPrefix(subject, "[KU Spot] ")
	if err := prepareNotificationView(&data, event, preview, bytes.Equal(bytes.TrimSpace(payload), []byte("{}"))); err != nil {
		return "", "", err
	}
	if data.Reference != "" {
		data.Preheader = data.Reference + " · " + data.Preheader
	}
	if err := prepareNotificationLinks(&data, preview, inlineCIDs); err != nil {
		return "", "", err
	}
	var plain, rich bytes.Buffer
	if err := textLayout.Execute(&plain, data); err != nil {
		return "", "", err
	}
	if err := htmlLayout.Execute(&rich, data); err != nil {
		return "", "", err
	}
	return plain.String(), rich.String(), nil
}

func safeURL(link *url.URL) bool {
	return (link.Scheme == "http" || link.Scheme == "https") && link.Hostname() != "" && link.User == nil
}

func prepareNotificationView(data *view, event domain.EventType, preview string, legacy bool) error {
	if legacy {
		link, err := url.Parse(preview)
		if err != nil || !safeURL(link) {
			return errors.New("invalid legacy notification link")
		}
		data.BaseURL, data.CTAURL = link.Scheme+"://"+link.Host, preview
		data.CTA = "ดูรายละเอียด"
		if event == domain.WaitingInformation {
			link.Fragment = "thread"
			data.CTAURL = link.String()
			data.CTA = "เปิดช่องทางสนทนาส่วนตัว"
		}
		data.Preheader = "มีอัปเดตเกี่ยวกับเรื่องที่คุณแจ้งใน KU Spot"
		return nil
	}
	switch event {
	case domain.ConfirmedNew, domain.ConfirmedExisting:
		return configureConfirmation(event, data)
	case domain.EventReportReassigned:
		return configureReassignment(data)
	case domain.ReportRejected:
		return configureRejection(data)
	case domain.WaitingInformation:
		return configureThread(data)
	case domain.DepartmentAction:
		return configureProgress(data)
	case domain.Resolved:
		return configureResolution(data, preview)
	default:
		return errors.New("unsupported notification event")
	}
}

func configureConfirmation(event domain.EventType, data *view) error {
	data.Confirmation = true
	data.Reference = data.TicketNumber
	data.Heading = "ยืนยันรายงานและเชื่อมเข้ากับเรื่องเดิม"
	data.Lead = "เชื่อมเข้ากับเรื่องที่กำลังดำเนินการอยู่แล้ว"
	data.Preheader = "เชื่อมรายงานของคุณเข้ากับเรื่องเดิมแล้ว"
	if event == domain.ConfirmedNew {
		data.Heading = "ยืนยันรายงานและสร้างเรื่องใหม่"
		data.Lead = "ได้รับการยืนยันและเปิดเป็นเรื่องใหม่ให้หน่วยงานดำเนินการ"
		data.Preheader = "เปิดเรื่องใหม่จากรายงานของคุณแล้ว"
	}
	data.CTA = "ดูรายละเอียดเรื่อง"
	if data.ReportNumber == "" || data.TicketNumber == "" || data.Status == "" || data.Severity == "" {
		return errors.New("missing confirmation details")
	}
	return nil
}

func configureReassignment(data *view) error {
	data.Reassignment = true
	data.Reference = data.TicketNumber
	data.Heading = "ย้ายรายงานไปยังเรื่องอื่นแล้ว"
	data.Preheader = "รายงานของคุณเชื่อมกับเรื่องปลายทางแล้ว"
	data.CTA = "ดูเรื่องปลายทาง"
	if data.ReportNumber == "" || data.PreviousTicketNumber == "" || data.TicketNumber == "" || data.TicketTitle == "" {
		return errors.New("missing report reassignment details")
	}
	return nil
}

func configureRejection(data *view) error {
	data.Rejection, data.Status, data.CTA = true, "REJECTED", "ดูรายงานของฉัน"
	data.Reference = data.ReportNumber
	data.Heading = "รายงานของคุณไม่ได้รับการยืนยัน"
	data.Lead = "ผู้ตรวจสอบพิจารณารายงานของคุณแล้ว คุณสามารถอ่านเหตุผลด้านล่าง"
	data.Preheader = "แจ้งผลการตรวจสอบรายงานของคุณ"
	if data.ReportNumber == "" || data.Reason == "" {
		return errors.New("missing rejection details")
	}
	return nil
}

func configureThread(data *view) error {
	data.Thread, data.Status, data.CTA = true, "WAITING_INFORMATION", "เปิดช่องทางสนทนาส่วนตัว"
	data.Reference = data.TicketNumber
	data.Heading = "ขอข้อมูลเพิ่มเติม"
	data.ThreadOpener = threadRoleLabels[data.Role]
	if data.Role == "DEPARTMENT_STAFF" && data.AuthorDepartment != "" {
		data.ThreadOpener = data.AuthorDepartment
	}
	if data.ThreadOpener == "" {
		data.ThreadOpener = "ผู้ดูแลเรื่อง"
	}
	if data.OpenedAt.IsZero() {
		data.OpenedAt = data.MessageAt
	}
	data.Lead = data.ThreadOpener + " เปิดช่องทางสนทนาส่วนตัวเพื่อขอข้อมูลเพิ่มเติม"
	data.Preheader = "มีคำขอข้อมูลเพิ่มเติมเกี่ยวกับเรื่องที่คุณแจ้ง"
	if data.TicketNumber == "" {
		return errors.New("missing thread reference")
	}
	return nil
}

func configureProgress(data *view) error {
	data.Progress, data.Status, data.CTA = true, "IN_PROGRESS", "ดูรายละเอียดเรื่อง"
	data.Reference = data.TicketNumber
	data.Heading = "อัปเดตความคืบหน้าการดำเนินงาน"
	data.Lead = "หน่วยงานที่รับผิดชอบได้บันทึกความคืบหน้าสำหรับเรื่องที่คุณแจ้ง"
	data.Preheader = "มีบันทึกความคืบหน้าการดำเนินงานใหม่"
	data.ImageHeading = "รูปภาพประกอบการดำเนินงาน"
	if data.TicketNumber == "" || data.DepartmentName == "" || data.ActivitySummary == "" || data.ActivityAt.IsZero() {
		return errors.New("missing progress details")
	}
	return nil
}

func configureResolution(data *view, preview string) error {
	data.ImageHeading = "รูปภาพประกอบการแก้ไข"
	data.Resolution, data.Status, data.CTA = true, "RESOLVED", "ให้คะแนนการแก้ไข"
	data.SecondaryURL = preview
	data.Reference = data.TicketNumber
	data.Heading = "เรื่องที่คุณแจ้งได้รับการแก้ไขแล้ว"
	data.Lead = "หน่วยงานที่รับผิดชอบดำเนินการเสร็จแล้ว คุณสามารถอ่านสรุปและให้คะแนนได้"
	data.Preheader = "อ่านสรุปผลและให้คะแนนการแก้ไข"
	if data.TicketNumber == "" || data.ResolvedAt.IsZero() {
		return errors.New("missing resolution details")
	}
	return nil
}

func prepareNotificationLinks(data *view, preview string, inlineCIDs map[string]string) error {
	for _, raw := range []string{data.CTAURL, data.BaseURL, preview} {
		link, err := url.Parse(raw)
		if err != nil || !safeURL(link) {
			return errors.New("invalid notification link")
		}
	}
	if !data.Progress && !data.Resolution {
		return nil
	}
	for _, img := range data.EvidenceImages {
		image, err := notificationImage(img, data.BaseURL, inlineCIDs, len(data.Images)+1, data.Resolution)
		if err != nil {
			return err
		}
		data.Images = append(data.Images, image)
	}
	return nil
}

func notificationImage(img domain.EvidenceImage, baseURL string, inlineCIDs map[string]string, number int, isResolution bool) (evidenceView, error) {
	id, err := uuid.Parse(img.ID)
	if err != nil || id == uuid.Nil || id.String() != img.ID || img.PreviewURL != "/api/v1/media/activity-images/"+img.ID {
		return evidenceView{}, errors.New("invalid evidence image reference")
	}
	fullURL := strings.TrimRight(baseURL, "/") + img.PreviewURL
	link, err := url.Parse(fullURL)
	if err != nil || !safeURL(link) || link.Path != img.PreviewURL || link.RawQuery != "" || link.Fragment != "" {
		return evidenceView{}, errors.New("invalid evidence image link")
	}
	cid := inlineCIDs[img.ID]
	if cid != "evidence-"+img.ID+"@ku-spot.local" {
		cid = ""
	}
	image := evidenceView{FullURL: fullURL, CID: cid, Number: number}
	if isResolution {
		image.DepartmentName = img.DepartmentName
	}
	return image, nil
}
