package postgres

import (
	"context"
	"encoding/json"
	"errors"
	ticketdb "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	"strings"
	"time"

	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
	"gorm.io/gorm"
)

type LatestAnalysisReader interface {
	LatestByReportIDs(ctx context.Context, reportIDs []string, includeEmbedding bool) (map[string]report.AIAnalysisRun, error)
}

type Repository struct {
	db       *database.Connection
	analyses LatestAnalysisReader
}

func New(db *database.Connection, analyses LatestAnalysisReader) *Repository {
	return &Repository{db: db, analyses: analyses}
}

type PlaceColumns struct {
	LocationID, LocationName, LocationDetailNote *string
	Lat, Lng                                     *float64
}

func (p PlaceColumns) location() app.Location {
	return app.Location{LocationID: p.LocationID, LocationName: p.LocationName, DetailNote: p.LocationDetailNote, Lat: p.Lat, Lng: p.Lng}
}

type ReportColumns struct {
	CampusID                                               string
	ID, ReportNumber, Title, Description, ReporterUsername string
	AIGeneratedTitle                                       *string
	Version                                                int
	SubmittedAt                                            time.Time
	PlaceColumns                                           `gorm:"embedded"`
}

type queueRow struct {
	ReportColumns                                        `gorm:"embedded"`
	UpdatedAt                                            time.Time
	IsSelfReported                                       bool
	RequestedTargetTicketID, RequestedTargetTicketNumber *string
}

func utcTime(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	utc := value.UTC()
	return &utc
}

func reportEntry(row ReportColumns, images map[string][]app.Image) app.ReportEntry {
	evidence := images[row.ID]
	if evidence == nil {
		evidence = []app.Image{}
	}
	return app.ReportEntry{ID: row.ID, CampusID: row.CampusID, ReportNumber: row.ReportNumber, Version: row.Version, Title: row.Title,
		AIGeneratedTitle: row.AIGeneratedTitle, Description: row.Description, ReporterUsername: row.ReporterUsername,
		SubmittedAt: row.SubmittedAt.UTC(), Location: row.location(), Images: evidence}
}

func (r *Repository) reportQuery(ctx context.Context) *gorm.DB {
	return r.db.DB(ctx).Table("reports r").Joins("JOIN users u ON u.id = r.reporter_id")
}

const reportColumns = "r.id, r.campus_id, r.report_number, r.version, r.title, r.ai_generated_title, r.description, r.location_id, r.location_name, r.location_detail_note, r.lat, r.lng, u.username AS reporter_username, r.submitted_at"

func (r *Repository) Queue(ctx context.Context, actor string, filter app.QueueFilter, page pagination.Query) ([]app.QueueItem, int64, error) {
	q, err := r.queueQuery(ctx, actor, filter)
	if err != nil {
		return nil, 0, err
	}
	var total int64
	if err := q.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []queueRow
	err = q.Select(reportColumns+", r.updated_at, r.reporter_id = ? AS is_self_reported, r.requested_target_ticket_id, t.ticket_number AS requested_target_ticket_number", actor).
		Joins("LEFT JOIN tickets t ON t.id = r.requested_target_ticket_id").
		Order("r.submitted_at DESC, r.id DESC").Limit(page.Size).Offset(page.Offset()).Scan(&rows).Error
	if err != nil {
		return nil, 0, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	images, err := r.images(ctx, ids)
	if err != nil {
		return nil, 0, err
	}
	var aiRuns map[string]report.AIAnalysisRun
	if r.analyses != nil && len(ids) > 0 {
		aiRuns, err = r.analyses.LatestByReportIDs(ctx, ids, false)
		if err != nil {
			return nil, 0, err
		}
	}
	items := make([]app.QueueItem, 0, len(rows))
	for _, row := range rows {
		var latestAI *app.AIAnalysisRun
		if run, ok := aiRuns[row.ID]; ok {
			latestAI = app.ToAIAnalysisRun(run)
		}
		items = append(items, app.QueueItem{ReportEntry: reportEntry(row.ReportColumns, images), UpdatedAt: row.UpdatedAt.UTC(),
			IsSelfReported: row.IsSelfReported, RequestedTargetTicketID: row.RequestedTargetTicketID,
			RequestedTargetTicketNumber: row.RequestedTargetTicketNumber, LatestAiRun: latestAI})
	}
	return items, total, nil
}

func (r *Repository) queueQuery(ctx context.Context, actor string, filter app.QueueFilter) (*gorm.DB, error) {
	q := r.reportQuery(ctx).Where("r.status = 'PENDING_REVIEW'")
	if err := guardReportNumber(q, actor, filter.ReportNumber); err != nil {
		return nil, err
	}
	q = q.Where(reportCampusScope, actor)
	if filter.CampusID != "" {
		q = q.Where("r.campus_id = ?", filter.CampusID)
	}

	if filter.ReportNumber != "" {
		q = q.Where("r.report_number = ?", filter.ReportNumber)
		// Check the exact pending Report before list filters or pagination can hide it.
		var selfReported bool
		err := q.Session(&gorm.Session{}).Select("r.reporter_id = ?", actor).Scan(&selfReported).Error
		if err != nil {
			return nil, err
		}
		if selfReported {
			return nil, domain.ErrSoD
		}
	} else {
		q = q.Where("r.reporter_id <> ?", actor)
	}
	if filter.Search != "" {
		q = q.Where("strpos(lower(concat_ws(' ', r.report_number, r.title, r.ai_generated_title, r.description, r.location_name)), lower(?)) > 0 OR strpos(lower(u.username), lower(?)) > 0", filter.Search, usernameSearch(filter.Search))
	}
	if filter.AIStatus != "" {
		q = q.Joins(`LEFT JOIN LATERAL (
			SELECT status FROM ai_analysis_runs ar
			WHERE ar.report_id = r.id
				AND ar.report_version = r.version
				AND NOT ar.is_outdated
			ORDER BY ar.report_version DESC, ar.created_at DESC, ar.id DESC
			LIMIT 1
		) latest_ai ON true`)
		if filter.AIStatus == "NOT_RUN" {
			q = q.Where("latest_ai.status IS NULL")
		} else {
			q = q.Where("latest_ai.status = ?", filter.AIStatus)
		}
	}
	return q, nil
}

func guardReportNumber(query *gorm.DB, actor, number string) error {
	if number == "" {
		return nil
	}
	var outside bool
	err := query.Session(&gorm.Session{}).Select("NOT "+reportCampusScope, actor).
		Where("r.report_number = ?", number).Scan(&outside).Error
	if err == nil && outside {
		return apperror.Forbidden
	}
	return err
}

func usernameSearch(q string) string {
	if q == "@" {
		return q
	}
	return strings.TrimPrefix(q, "@")
}

const activeStatuses = "('CONFIRMED','IN_PROGRESS','WAITING_INFORMATION')"

const confirmedReporter = `EXISTS (SELECT 1 FROM reports r WHERE r.ticket_id = t.id AND r.status = 'CONFIRMED' AND r.reporter_id = ?)`

const reportCampusScope = `EXISTS (SELECT 1 FROM users reviewer WHERE reviewer.id = ? AND reviewer.reviewer_campus_id = r.campus_id)`
const ticketCampusScope = `EXISTS (SELECT 1 FROM users reviewer WHERE reviewer.id = ? AND reviewer.reviewer_campus_id = t.campus_id)`

func (r *Repository) RequireTicketCampus(ctx context.Context, id, actor string) error {
	var row struct{ Allowed bool }
	err := r.db.DB(ctx).Table("tickets t").
		Select(ticketCampusScope+" AS allowed", actor).
		Where("t.id = ?", id).
		Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ticket.ErrNotFound
	}
	if err != nil {
		return err
	}
	if !row.Allowed {
		return apperror.Forbidden
	}
	return nil
}

func (r *Repository) Counts(ctx context.Context, actor string) (app.QueueCounts, error) {
	var counts app.QueueCounts
	err := r.db.DB(ctx).Raw(`SELECT count(*) AS pending_count, count(*) AS reviewable_count,
		(SELECT count(*) FROM tickets t WHERE t.status IN `+activeStatuses+` AND NOT `+confirmedReporter+` AND `+ticketCampusScope+`) AS active_ticket_count
		FROM reports r WHERE status='PENDING_REVIEW' AND reporter_id <> ? AND `+reportCampusScope, actor, actor, actor, actor).Scan(&counts).Error
	return counts, err
}

func (r *Repository) ConfirmedReporterIDs(ctx context.Context, id string) ([]string, error) {
	var ids []string
	err := r.db.DB(ctx).Table("reports").Where("ticket_id = ? AND status = 'CONFIRMED'", id).
		Distinct().Pluck("reporter_id", &ids).Error
	return ids, err
}

func (r *Repository) LatestAnalysis(ctx context.Context, reportID string) (*report.AIAnalysisRun, error) {
	if r.analyses == nil || reportID == "" {
		return nil, nil
	}
	runs, err := r.analyses.LatestByReportIDs(ctx, []string{reportID}, true)
	if err != nil {
		return nil, err
	}
	run, ok := runs[reportID]
	if !ok {
		return nil, nil
	}
	return &run, nil
}

func (r *Repository) images(ctx context.Context, ids []string) (map[string][]app.Image, error) {
	out := make(map[string][]app.Image, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var rows []struct {
		ID, ReportID, FileName, MimeType string
		SizeBytes, SortOrder             int
	}
	if err := r.db.DB(ctx).Table("report_images").Where("report_id IN ?", ids).Order("sort_order, id").Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.ReportID] = append(out[row.ReportID], app.Image{ID: row.ID, FileName: row.FileName, MimeType: row.MimeType,
			SizeBytes: row.SizeBytes, SortOrder: row.SortOrder, PreviewURL: "/api/v1/media/report-images/" + row.ID})
	}
	return out, nil
}

type ticketRow struct {
	CampusID                                                   string
	ticketdb.SeveritySnapshot                                  `gorm:"embedded"`
	ID, TicketNumber, Title, Summary, CategoryID, CategoryName string
	Status                                                     ticket.TicketStatus
	Severity                                                   ticket.Severity
	PlaceColumns                                               `gorm:"embedded"`
	ConfirmedReportCount                                       int64
	IsSelfReported                                             bool
	ThumbnailURL                                               *string
	ConfirmedAt                                                time.Time
	ReevaluationRevision                                       int
	ResolvedAt                                                 *time.Time
	ResolutionSummary                                          *string
}

const ticketColumns = `t.*, c.name AS category_name,
	(SELECT count(*) FROM reports r WHERE r.ticket_id = t.id AND r.status = 'CONFIRMED') AS confirmed_report_count,
	` + confirmedReporter + ` AS is_self_reported,
	(SELECT '/api/v1/media/report-images/' || i.id::text FROM reports r
	 JOIN report_images i ON i.report_id = r.id WHERE r.ticket_id = t.id AND r.status = 'CONFIRMED'
	 ORDER BY r.submitted_at, r.id, i.sort_order, i.id LIMIT 1) AS thumbnail_url`

func summary(row ticketRow, assignments map[string][]app.TicketDepartment, reevals map[string]*app.TicketAIReevaluation) app.TicketSummary {
	departments := assignments[row.ID]
	if departments == nil {
		departments = []app.TicketDepartment{}
	}
	return app.TicketSummary{ID: row.ID, CampusID: row.CampusID, TicketNumber: row.TicketNumber, Title: row.Title, Summary: row.Summary,
		Status: row.Status, Severity: row.Severity, SeverityAssessment: row.Assessment(row.Severity), CategoryID: row.CategoryID, CategoryName: row.CategoryName, Location: row.location(), Departments: departments,
		ConfirmedReportCount: row.ConfirmedReportCount, IsSelfReported: row.IsSelfReported, ThumbnailURL: row.ThumbnailURL, ConfirmedAt: row.ConfirmedAt.UTC(),
		PendingReevaluation: reevals[row.ID]}
}

type assignmentRow struct {
	TicketID, DepartmentID, Name, AssignedBy string
	AssignedAt                               time.Time
	IsCompleted                              bool
	CompletedBy, CompletionNote              *string
	CompletedAt                              *time.Time
}

type activityRow struct {
	EvidenceImages               []byte
	ID, ActorRole, Summary       string
	Type                         ticket.PublicActivityType
	DepartmentID, DepartmentName *string
	OldStatus, NewStatus         *ticket.TicketStatus
	CreatedAt                    time.Time
}

func (r *Repository) assignments(ctx context.Context, ids []string) (map[string][]app.TicketDepartment, error) {
	out := make(map[string][]app.TicketDepartment, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var rows []assignmentRow
	err := r.db.DB(ctx).Table("ticket_department_assignments a").Select("a.*, d.name").
		Joins("JOIN departments d ON d.id = a.department_id").Where("a.ticket_id IN ?", ids).
		Order("LOWER(d.name), a.department_id").Scan(&rows).Error
	for _, row := range rows {
		out[row.TicketID] = append(out[row.TicketID], app.TicketDepartment{
			DepartmentID: row.DepartmentID, Name: row.Name, AssignedBy: row.AssignedBy, AssignedAt: row.AssignedAt.UTC(),
			IsCompleted: row.IsCompleted, CompletedBy: row.CompletedBy, CompletedAt: utcTime(row.CompletedAt), CompletionNote: row.CompletionNote,
		})
	}
	return out, err
}

func (r *Repository) Tickets(ctx context.Context, actor string, filter app.TicketFilter, page pagination.Query) ([]app.TicketSummary, int64, error) {
	q := r.db.DB(ctx).Table("tickets t").Joins("JOIN categories c ON c.id = t.category_id").
		Where("NOT "+confirmedReporter, actor).Where(ticketCampusScope, actor)
	if filter.CampusID != "" {
		q = q.Where("t.campus_id = ?", filter.CampusID)
	}
	if len(filter.IDs) > 0 {
		q = q.Where("t.id IN ?", filter.IDs)
	}
	if filter.Status == "" {
		q = q.Where("t.status IN " + activeStatuses)
	} else {
		q = q.Where("t.status = ?", filter.Status)
	}
	if filter.Severity != "" {
		q = q.Where("t.severity = ?", filter.Severity)
	}
	if filter.Search != "" {
		q = q.Where(`(strpos(lower(concat_ws(' ',t.ticket_number,t.title,t.summary,t.location_name)), lower(?)) > 0
			OR EXISTS (SELECT 1 FROM reports r JOIN users u ON u.id = r.reporter_id WHERE r.ticket_id=t.id
				AND r.status='CONFIRMED' AND strpos(lower(u.username), lower(?)) > 0))`, filter.Search, usernameSearch(filter.Search))
	}
	var total int64
	if err := q.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []ticketRow
	if err := q.Select(ticketColumns, actor).Order("t.confirmed_at DESC, t.id DESC").Limit(page.Size).Offset(page.Offset()).Scan(&rows).Error; err != nil {
		return nil, 0, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	assignments, err := r.assignments(ctx, ids)
	if err != nil {
		return nil, 0, err
	}
	reevals, err := r.pendingReevaluations(ctx, ids)
	if err != nil {
		return nil, 0, err
	}
	items := make([]app.TicketSummary, 0, len(rows))
	for _, row := range rows {
		items = append(items, summary(row, assignments, reevals))
	}
	return items, total, nil
}

func (r *Repository) Ticket(ctx context.Context, actor, number string) (app.TicketDetail, error) {
	var row ticketRow
	err := r.db.DB(ctx).Table("tickets t").Joins("JOIN categories c ON c.id = t.category_id").Select(ticketColumns, actor).Where("t.ticket_number = ?", number).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return app.TicketDetail{}, ticket.ErrNotFound
	}
	if err != nil {
		return app.TicketDetail{}, err
	}
	if err := r.RequireTicketCampus(ctx, row.ID, actor); err != nil {
		return app.TicketDetail{}, err
	}
	assignments, err := r.assignments(ctx, []string{row.ID})
	if err != nil {
		return app.TicketDetail{}, err
	}
	reevals, err := r.pendingReevaluations(ctx, []string{row.ID})
	if err != nil {
		return app.TicketDetail{}, err
	}
	var reports []ReportColumns
	err = r.reportQuery(ctx).Select(reportColumns).Where("r.ticket_id = ? AND r.status = 'CONFIRMED'", row.ID).
		Order("r.submitted_at, r.id").Scan(&reports).Error
	if err != nil {
		return app.TicketDetail{}, err
	}
	ids := make([]string, 0, len(reports))
	for _, rep := range reports {
		ids = append(ids, rep.ID)
	}
	images, err := r.images(ctx, ids)
	if err != nil {
		return app.TicketDetail{}, err
	}
	entries := make([]app.ReportEntry, 0, len(reports))
	for _, rep := range reports {
		entries = append(entries, reportEntry(rep, images))
	}
	var activityRows []activityRow
	err = r.db.DB(ctx).Table("public_activity_events e").Select("e.*, d.name AS department_name").
		Joins("LEFT JOIN departments d ON d.id = e.department_id").
		Where("e.ticket_id = ?", row.ID).
		Order("e.created_at, (e.type='AUTO_RESOLVED'), e.activity_sequence ASC NULLS FIRST, e.id").
		Scan(&activityRows).Error
	if err != nil {
		return app.TicketDetail{}, err
	}
	activities := make([]app.PublicActivity, 0, len(activityRows))
	for _, event := range activityRows {
		var images []media.PublicEvidenceImage
		if err := json.Unmarshal(event.EvidenceImages, &images); err != nil {
			return app.TicketDetail{}, err
		}
		activities = append(activities, app.PublicActivity{
			ID: event.ID, Type: event.Type, ActorRole: event.ActorRole, Summary: event.Summary,
			DepartmentID: event.DepartmentID, DepartmentName: event.DepartmentName, OldStatus: event.OldStatus,
			NewStatus: event.NewStatus, CreatedAt: event.CreatedAt.UTC(), EvidenceImages: images,
		})
	}
	return app.TicketDetail{TicketSummary: summary(row, assignments, reevals), Reports: entries, PublicActivities: activities,
		ReevaluationRevision: row.ReevaluationRevision, ResolvedAt: utcTime(row.ResolvedAt), ResolutionSummary: row.ResolutionSummary}, err
}
