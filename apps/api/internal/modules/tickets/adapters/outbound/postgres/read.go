package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	mediadomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
	"gorm.io/gorm"
)

const counts = `(SELECT count(*) FROM reports r WHERE r.ticket_id=t.id AND r.status='CONFIRMED') AS report_count,
	(SELECT count(*) FROM ticket_affected_users a WHERE a.ticket_id=t.id) AS affected_count`

const thumbnailColumn = `(SELECT i.id FROM (SELECT r.id FROM reports r WHERE r.ticket_id=t.id AND r.status='CONFIRMED'
	ORDER BY r.submitted_at, r.id LIMIT 1) first_report
	JOIN report_images i ON i.report_id=first_report.id ORDER BY i.sort_order,i.id LIMIT 1) AS thumbnail_id`

const cardColumns = `t.campus_id,campus.name_th AS campus_name,t.id,t.ticket_number,t.title,t.summary,t.status,t.severity,t.category_id,c.name AS category_name,
	t.location_id,t.location_name,t.location_detail_note AS detail_note,t.lat,t.lng,t.confirmed_at,t.resolved_at,t.resolution_summary,` + counts + `,` + thumbnailColumn

type cardRow struct {
	SeveritySnapshot                                                                 `gorm:"embedded"`
	ID, TicketNumber, Title, Summary, CategoryID, CategoryName, CampusID, CampusName string
	Status                                                                           domain.TicketStatus
	Severity                                                                         domain.Severity
	LocationName                                                                     string
	LocationID, DetailNote                                                           *string
	Lat, Lng                                                                         float64
	ReportCount, AffectedCount                                                       int64
	ConfirmedAt                                                                      time.Time
	ResolvedAt                                                                       *time.Time
	ThumbnailID, ResolutionSummary                                                   *string
	MyDepartmentCompleted, IsSelfReported                                            bool
}

func (row cardRow) card(departments []app.Department) app.TicketCard {
	if departments == nil {
		departments = []app.Department{}
	}
	return app.TicketCard{
		CampusID: row.CampusID, CampusName: row.CampusName, ID: row.ID, TicketNumber: row.TicketNumber, Title: row.Title, Summary: row.Summary,
		Status: row.Status, Severity: row.Severity, CategoryID: row.CategoryID, CategoryName: row.CategoryName,
		Location:    app.Location{LocationID: row.LocationID, LocationName: row.LocationName, DetailNote: row.DetailNote, Lat: row.Lat, Lng: row.Lng},
		Departments: departments, ReportCount: row.ReportCount, AffectedCount: row.AffectedCount,
		ThumbnailURL: preview(row.ThumbnailID), ConfirmedAt: row.ConfirmedAt.UTC(), ResolvedAt: utcTime(row.ResolvedAt),
	}
}

func preview(id *string) *string {
	if id == nil {
		return nil
	}
	url := media.PreviewURL(*id)
	return &url
}

func (r *Repository) ticketQuery(ctx context.Context) *gorm.DB {
	return r.db.DB(ctx).Table("tickets t").Joins("JOIN categories c ON c.id=t.category_id").Joins("JOIN campuses campus ON campus.id=t.campus_id")
}

func filterTickets(query *gorm.DB, f app.Filter, public bool) *gorm.DB {
	query = query.Where("t.status IN ?", f.Statuses)
	if f.CampusID != "" {
		query = query.Where("t.campus_id=?", f.CampusID)
	}
	if f.Severity != "" {
		query = query.Where("t.severity=?", f.Severity)
	}
	if f.CategoryID != "" {
		query = query.Where("t.category_id=?", f.CategoryID)
	}
	if f.LocationID != "" {
		query = query.Where("t.location_id=?", f.LocationID)
	}
	if f.DepartmentID != "" {
		query = query.Where("EXISTS (SELECT 1 FROM ticket_department_assignments a WHERE a.ticket_id=t.id AND a.department_id=?)", f.DepartmentID)
	}
	if f.From != nil {
		query = query.Where("t.confirmed_at>=?", *f.From)
	}
	if f.Until != nil {
		query = query.Where("t.confirmed_at<?", *f.Until)
	}
	if f.Search != "" {
		fields := []string{"t.ticket_number", "t.title", "t.summary", "t.location_name", "t.location_detail_note", "c.name"}
		predicates := make([]string, 0, len(fields)+2)
		args := make([]any, 0, len(fields)+2)
		for _, field := range fields {
			predicates = append(predicates, "strpos(lower("+field+"), lower(?)) > 0")
			args = append(args, f.Search)
		}
		if public {
			predicates = append(predicates, `EXISTS (SELECT 1 FROM ticket_department_assignments a
				JOIN departments d ON d.id = a.department_id
				WHERE a.ticket_id = t.id AND strpos(lower(d.name), lower(?)) > 0)`)
			args = append(args, f.Search)
			predicates = append(predicates, `EXISTS (SELECT 1 FROM reports r
				WHERE r.ticket_id = t.id AND r.status = 'CONFIRMED' AND strpos(lower(r.description), lower(?)) > 0)`)
			args = append(args, f.Search)
		}
		query = query.Where("("+strings.Join(predicates, " OR ")+")", args...)
	}
	return query
}

func (r *Repository) departments(ctx context.Context, ids []string) (map[string][]app.Department, error) {
	result := make(map[string][]app.Department, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	var rows []struct {
		app.Department
		TicketID string
	}
	err := r.db.DB(ctx).Table("ticket_department_assignments a").
		Select("a.ticket_id,a.department_id,d.name AS department_name,a.is_completed,a.completed_at,a.completion_note").
		Joins("JOIN departments d ON d.id=a.department_id").Where("a.ticket_id IN ?", ids).
		Order("lower(d.name),a.department_id").Scan(&rows).Error
	for _, row := range rows {
		row.CompletedAt = utcTime(row.CompletedAt)
		result[row.TicketID] = append(result[row.TicketID], row.Department)
	}
	return result, err
}

func (r *Repository) cards(ctx context.Context, query *gorm.DB, columns string, page pagination.Query, args ...any) ([]cardRow, map[string][]app.Department, int64, error) {
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, nil, 0, err
	}
	var rows []cardRow
	if err := query.Select(columns, args...).Order("t.confirmed_at DESC,t.id DESC").
		Offset(page.Offset()).Limit(page.Size).Scan(&rows).Error; err != nil {
		return nil, nil, 0, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	departments, err := r.departments(ctx, ids)
	return rows, departments, total, err
}

func (r *Repository) ListPublic(ctx context.Context, f app.Filter, page pagination.Query) (pagination.Result[app.TicketCard], error) {
	rows, departments, total, err := r.cards(ctx, filterTickets(r.ticketQuery(ctx), f, true), cardColumns, page)
	items := make([]app.TicketCard, 0, len(rows))
	for _, row := range rows {
		items = append(items, row.card(departments[row.ID]))
	}
	return pagination.New(page, items, total), err
}

const maxMapMarkers = 500

func (r *Repository) ListMap(ctx context.Context, f app.Filter, page *pagination.Query) (app.MapResult, error) {
	base := filterTickets(r.ticketQuery(ctx), f, true)
	if f.CampusID == "" {
		base = base.Where("lower(campus.code) = 'bkn'")
	}
	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return app.MapResult{}, err
	}
	type markerRow struct {
		app.Marker  `gorm:"embedded"`
		ThumbnailID *string
	}
	var rows []markerRow
	query := base.
		Select("t.campus_id,campus.name_th AS campus_name,t.id,t.ticket_number,t.title,t.status,t.severity,t.lat,t.lng,t.location_name,t.category_id,c.name AS category_name,t.confirmed_at," + counts + "," + thumbnailColumn).
		Order("t.confirmed_at DESC,t.id DESC")
	if page != nil {
		query = query.Offset(page.Offset()).Limit(page.Size)
	} else {
		query = query.Limit(maxMapMarkers)
	}
	err := query.Scan(&rows).Error
	items := make([]app.Marker, 0, len(rows))
	for _, row := range rows {
		marker := row.Marker
		marker.ConfirmedAt = marker.ConfirmedAt.UTC()
		marker.ThumbnailURL = preview(row.ThumbnailID)
		items = append(items, marker)
	}
	return app.MapResult{
		Items:      items,
		TotalItems: total,
		Truncated:  page == nil && total > int64(len(items)),
	}, err
}

func (r *Repository) FindDetail(ctx context.Context, number string) (app.TicketDetail, error) {
	var row cardRow
	const severityColumns = ",t.safety_risk,t.operational_impact,t.affected_scope,t.urgency,t.risk_score,t.safety_override_triggered,t.severity_policy_snapshot"
	if err := r.ticketQuery(ctx).Select(cardColumns+severityColumns).Where("t.ticket_number=?", number).Take(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			err = domain.ErrNotFound
		}
		return app.TicketDetail{}, err
	}
	departments, err := r.departments(ctx, []string{row.ID})
	if err != nil {
		return app.TicketDetail{}, err
	}
	activities, err := r.activities(ctx, row.ID)
	return app.TicketDetail{SavedSeverityAssessment: row.Assessment(row.Severity), TicketCard: row.card(departments[row.ID]), PublicActivities: activities, ResolutionSummary: row.ResolutionSummary}, err
}

func (r *Repository) activities(ctx context.Context, id string) ([]app.Activity, error) {
	var rows []struct {
		ID, ActorRole, Summary       string
		Type                         domain.PublicActivityType
		DepartmentID, DepartmentName *string
		OldStatus, NewStatus         *domain.TicketStatus
		CreatedAt                    time.Time
		EvidenceJSON                 []byte
	}
	err := r.db.DB(ctx).Table("public_activity_events e").Select(`e.id,e.type,e.actor_role,e.department_id,
		d.name AS department_name,e.old_status,e.new_status,e.summary,e.evidence_images AS evidence_json,e.created_at`).
		Joins("LEFT JOIN departments d ON d.id=e.department_id").Where("e.ticket_id=?", id).
		Order("e.created_at,(e.type='AUTO_RESOLVED'),e.activity_sequence ASC NULLS FIRST,e.id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	result := make([]app.Activity, 0, len(rows))
	for _, row := range rows {
		var images []media.PublicEvidenceImage
		if err := json.Unmarshal(row.EvidenceJSON, &images); err != nil {
			return nil, err
		}
		result = append(result, app.Activity{
			ID: row.ID, Type: row.Type, ActorRole: row.ActorRole, Summary: row.Summary,
			DepartmentID: row.DepartmentID, DepartmentName: row.DepartmentName, OldStatus: row.OldStatus,
			NewStatus: row.NewStatus, CreatedAt: row.CreatedAt.UTC(), EvidenceImages: images,
		})
	}
	return result, nil
}

const reportColumns = `r.campus_id,campus.name_th AS campus_name,r.id,r.report_number,t.ticket_number,r.title,r.ai_generated_title,r.description,r.location_name,r.submitted_at,
	(SELECT i.id FROM report_images i WHERE i.report_id=r.id ORDER BY i.sort_order,i.id LIMIT 1) AS thumbnail_id`

type publicReportRow struct {
	app.ReportPreview `gorm:"embedded"`
	Location          app.Location `gorm:"embedded"`
	ReporterUsername  string
	ThumbnailID       *string
}

func (row publicReportRow) preview() app.ReportPreview {
	p := row.ReportPreview
	if p.LocationName == "" {
		p.LocationName = row.Location.LocationName
	}
	p.ThumbnailURL = preview(row.ThumbnailID)
	p.SubmittedAt = p.SubmittedAt.UTC()
	return p
}

func (r *Repository) reportsQuery(ctx context.Context) *gorm.DB {
	return r.db.DB(ctx).Table("reports r").Joins("JOIN tickets t ON t.id=r.ticket_id").Joins("JOIN campuses campus ON campus.id=r.campus_id").Where("r.status='CONFIRMED'")
}

func (r *Repository) publicReports(ctx context.Context, query *gorm.DB) ([]app.PublicReport, error) {
	rows := []publicReportRow{}
	err := query.Joins("JOIN users u ON u.id=r.reporter_id").
		Select(reportColumns + ",u.username AS reporter_username,r.location_id,r.location_detail_note AS detail_note,r.lat,r.lng").
		Order("r.submitted_at,r.id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	result := make([]app.PublicReport, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	if len(ids) == 0 {
		return result, nil
	}
	var images []struct {
		media.PublicEvidenceImage
		ReportID string
	}
	err = r.db.DB(ctx).Table("report_images").Select("id,report_id,mime_type,size_bytes,sort_order").
		Where("report_id IN ?", ids).Order("sort_order,id").Scan(&images).Error
	if err != nil {
		return nil, err
	}
	byReport := make(map[string][]media.PublicEvidenceImage, len(rows))
	for _, row := range images {
		row.FileName = row.ID + mediadomain.Extension(row.MIMEType)
		row.PreviewURL = media.PreviewURL(row.ID)
		byReport[row.ReportID] = append(byReport[row.ReportID], row.PublicEvidenceImage)
	}
	for _, row := range rows {
		images := byReport[row.ID]
		if images == nil {
			images = []media.PublicEvidenceImage{}
		}
		p := row.preview()
		row.Location.LocationName = p.LocationName
		result = append(result, app.PublicReport{ReportPreview: p, Location: row.Location, ReporterUsername: row.ReporterUsername, Images: images})
	}
	return result, nil
}

func (r *Repository) PublicReports(ctx context.Context, id string) ([]app.PublicReport, error) {
	return r.publicReports(ctx, r.reportsQuery(ctx).Where("r.ticket_id=?", id))
}

func (r *Repository) PublicReport(ctx context.Context, number string) (app.PublicReport, error) {
	rows, err := r.publicReports(ctx, r.reportsQuery(ctx).Where("r.report_number=?", number))
	if err != nil {
		return app.PublicReport{}, err
	}
	if len(rows) == 0 {
		return app.PublicReport{}, domain.ErrNotFound
	}
	return rows[0], nil
}

func (r *Repository) PublicProfile(ctx context.Context, username, campusID string, page pagination.Query) (app.Profile, error) {
	var user struct{ ID, Username string }
	// Intentionally omit is_active filtering so deactivated non-admin reporters' historical
	// CONFIRMED reports and /u/:username attribution links remain publicly readable (BR-AUTH-008..009).
	err := r.db.DB(ctx).Table("users u").Select("u.id,u.username").Where(`lower(u.username)=lower(?) AND
		NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role IN ('ADMINISTRATOR', 'CAMPUS_ADMINISTRATOR'))`, username).Take(&user).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			err = domain.ErrNotFound
		}
		return app.Profile{}, err
	}
	q := r.reportsQuery(ctx).Where("r.reporter_id=?", user.ID)
	if campusID != "" {
		q = q.Where("r.campus_id = ?", campusID)
	}
	var total int64
	if err := q.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return app.Profile{}, err
	}
	var rows []publicReportRow
	err = q.Select(reportColumns).Order("r.submitted_at DESC,r.id DESC").Offset(page.Offset()).Limit(page.Size).Scan(&rows).Error
	items := make([]app.ReportPreview, 0, len(rows))
	for _, row := range rows {
		items = append(items, row.preview())
	}
	return app.Profile{Username: user.Username, ConfirmedReportCount: total, Result: pagination.New(page, items, total)}, err
}

const confirmedReporter = `EXISTS (SELECT 1 FROM reports r WHERE r.ticket_id=t.id AND r.status='CONFIRMED' AND r.reporter_id=?)`

func (r *Repository) ListDepartment(ctx context.Context, actor identity.User, f app.Filter, page pagination.Query) (app.DepartmentList, error) {
	id := *actor.DepartmentID
	var summary app.DepartmentSummary
	err := r.db.DB(ctx).Table("departments d").Select(`d.id AS department_id,d.name AS department_name,
		count(*) FILTER (WHERE t.id IS NOT NULL AND t.status <> 'RESOLVED') AS active_count,
  count(*) FILTER (WHERE t.id IS NOT NULL AND t.status <> 'RESOLVED' AND NOT a.is_completed) AS pending_count,
  count(*) FILTER (WHERE t.id IS NOT NULL AND t.status <> 'RESOLVED' AND a.is_completed) AS waiting_others_count,
  count(*) FILTER (WHERE t.id IS NOT NULL AND t.status = 'RESOLVED') AS resolved_count`).
		Joins("LEFT JOIN ticket_department_assignments a ON a.department_id=d.id").
		Joins("LEFT JOIN tickets t ON t.id=a.ticket_id AND NOT "+confirmedReporter, actor.ID).
		Where("d.id=?", id).Group("d.id,d.name").Scan(&summary).Error
	if err != nil {
		return app.DepartmentList{}, err
	}
	q := filterTickets(r.ticketQuery(ctx), f, false).
		Joins("JOIN ticket_department_assignments my_a ON my_a.ticket_id=t.id AND my_a.department_id=?", id).
		Where("NOT "+confirmedReporter, actor.ID)
	if f.MyCompletion != nil {
		q = q.Where("my_a.is_completed = ?", *f.MyCompletion)
	}
	rows, depts, total, err := r.cards(ctx, q, cardColumns+`,my_a.is_completed AS my_department_completed,
		`+confirmedReporter+` AS is_self_reported`, page, actor.ID)
	items := make([]app.DepartmentCard, 0, len(rows))
	for _, row := range rows {
		items = append(items, app.DepartmentCard{TicketCard: row.card(depts[row.ID]), ConfirmedReportCount: row.ReportCount,
			MyDepartmentCompleted: row.MyDepartmentCompleted, IsSelfReported: row.IsSelfReported})
	}
	return app.DepartmentList{Result: pagination.New(page, items, total), Summary: summary}, err
}

func (r *Repository) IsMarked(ctx context.Context, id, user string) (bool, error) {
	var result bool
	err := r.db.DB(ctx).Raw("SELECT EXISTS (SELECT 1 FROM ticket_affected_users WHERE ticket_id=? AND user_id=?)", id, user).Scan(&result).Error
	return result, err
}

func (r *Repository) IsConfirmedReporter(ctx context.Context, id, user string) (bool, error) {
	var result bool
	err := r.db.DB(ctx).Raw("SELECT EXISTS (SELECT 1 FROM reports WHERE ticket_id=? AND reporter_id=? AND status='CONFIRMED')", id, user).Scan(&result).Error
	return result, err
}
