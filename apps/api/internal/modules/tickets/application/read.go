package application

import (
	"context"
	feedback "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type Filter struct {
	Search, CategoryID, LocationID, DepartmentID, CampusID string
	Statuses                                               []domain.TicketStatus
	Severity                                               domain.Severity
	From, Until                                            *time.Time
	MyCompletion                                           *bool
}

type Location struct {
	LocationID   *string `json:"locationId"`
	LocationName string  `json:"locationName"`
	DetailNote   *string `json:"detailNote"`
	Lat          float64 `json:"lat"`
	Lng          float64 `json:"lng"`
}

type Department struct {
	DepartmentID   string     `json:"departmentId"`
	DepartmentName string     `json:"departmentName"`
	IsCompleted    bool       `json:"isCompleted"`
	CompletedAt    *time.Time `json:"completedAt"`
	CompletionNote *string    `json:"completionNote"`
}

type TicketCard struct {
	CampusID      string              `json:"campusId"`
	CampusName    string              `json:"campusName"`
	ID            string              `json:"id"`
	TicketNumber  string              `json:"ticketNumber"`
	Title         string              `json:"title"`
	Summary       string              `json:"summary"`
	Status        domain.TicketStatus `json:"status"`
	Severity      domain.Severity     `json:"severity"`
	CategoryID    string              `json:"categoryId"`
	CategoryName  string              `json:"categoryName"`
	Location      Location            `json:"location"`
	Departments   []Department        `json:"departments"`
	ReportCount   int64               `json:"reportCount"`
	AffectedCount int64               `json:"affectedCount"`
	ThumbnailURL  *string             `json:"thumbnailUrl"`
	ConfirmedAt   time.Time           `json:"confirmedAt"`
	ResolvedAt    *time.Time          `json:"resolvedAt"`
}

type Marker struct {
	CampusID      string              `json:"campusId"`
	CampusName    string              `json:"campusName"`
	ID            string              `json:"id"`
	TicketNumber  string              `json:"ticketNumber"`
	Title         string              `json:"title"`
	Status        domain.TicketStatus `json:"status"`
	Severity      domain.Severity     `json:"severity"`
	Lat           float64             `json:"lat"`
	Lng           float64             `json:"lng"`
	LocationName  string              `json:"locationName"`
	CategoryID    string              `json:"categoryId"`
	CategoryName  string              `json:"categoryName"`
	ReportCount   int64               `json:"reportCount"`
	AffectedCount int64               `json:"affectedCount"`
	ThumbnailURL  *string             `json:"thumbnailUrl"`
	ConfirmedAt   time.Time           `json:"confirmedAt"`
}

type MapResult struct {
	Items      []Marker `json:"items"`
	TotalItems int64    `json:"totalItems"`
	Truncated  bool     `json:"truncated"`
}

type ReportPreview struct {
	CampusID         string    `json:"campusId"`
	CampusName       string    `json:"campusName"`
	ID               string    `json:"id"`
	ReportNumber     string    `json:"reportNumber"`
	TicketNumber     string    `json:"ticketNumber"`
	Title            string    `json:"title"`
	AIGeneratedTitle *string   `json:"aiGeneratedTitle"`
	Description      string    `json:"description"`
	ThumbnailURL     *string   `json:"thumbnailUrl"`
	LocationName     string    `json:"locationName"`
	SubmittedAt      time.Time `json:"submittedAt"`
}

type PublicReport struct {
	ReportPreview
	ReporterUsername string                      `json:"reporterUsername"`
	Location         Location                    `json:"location"`
	Images           []media.PublicEvidenceImage `json:"images"`
}

type Profile struct {
	Username             string `json:"username"`
	ConfirmedReportCount int64  `json:"confirmedReportCount"`
	pagination.Result[ReportPreview]
}

type Activity struct {
	ID             string                      `json:"id"`
	Type           domain.PublicActivityType   `json:"type"`
	ActorRole      string                      `json:"actorRole"`
	DepartmentID   *string                     `json:"departmentId"`
	DepartmentName *string                     `json:"departmentName"`
	OldStatus      *domain.TicketStatus        `json:"oldStatus"`
	NewStatus      *domain.TicketStatus        `json:"newStatus"`
	Summary        string                      `json:"summary"`
	EvidenceImages []media.PublicEvidenceImage `json:"evidenceImages"`
	CreatedAt      time.Time                   `json:"createdAt"`
}

type TicketDetail struct {
	SavedSeverityAssessment domain.SeverityAssessment `json:"-"`
	TicketCard
	ResolutionSummary *string    `json:"resolutionSummary"`
	PublicActivities  []Activity `json:"publicActivities"`
}

type Category struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type PublicDetail struct {
	TicketDetail
	Category                     Category             `json:"category"`
	Reports                      []PublicReport       `json:"reports"`
	ViewerHasMarkedAffected      bool                 `json:"viewerHasMarkedAffected"`
	ViewerCanManageAsReviewer    bool                 `json:"viewerCanManageAsReviewer"`
	ViewerCanOperateAsDepartment bool                 `json:"viewerCanOperateAsDepartment"`
	FeedbackAggregate            *feedback.Aggregate  `json:"feedbackAggregate"`
	ViewerCanSubmitFeedback      bool                 `json:"viewerCanSubmitFeedback"`
	ViewerFeedback               *feedback.Submission `json:"viewerFeedback"`
}

type DepartmentCard struct {
	TicketCard
	ConfirmedReportCount  int64 `json:"confirmedReportCount"`
	MyDepartmentCompleted bool  `json:"myDepartmentCompleted"`
	IsSelfReported        bool  `json:"isSelfReported"`
}

type DepartmentSummary struct {
	DepartmentID       string `json:"departmentId"`
	DepartmentName     string `json:"departmentName"`
	ActiveCount        int64  `json:"activeCount"`
	PendingCount       int64  `json:"pendingCount"`
	WaitingOthersCount int64  `json:"waitingOthersCount"`
	ResolvedCount      int64  `json:"resolvedCount"`
}

type DepartmentList struct {
	pagination.Result[DepartmentCard]
	Summary DepartmentSummary `json:"summary"`
}

type DepartmentDetail struct {
	SeverityAssessment domain.SeverityAssessment `json:"severityAssessment"`
	TicketDetail
	MyAssignment               Department `json:"myAssignment"`
	IsSelfReported             bool       `json:"isSelfReported"`
	IsLastIncompleteDepartment bool       `json:"isLastIncompleteDepartment"`
	ConfirmedReportCount       int64      `json:"confirmedReportCount"`
}

type Readers interface {
	ListPublic(context.Context, Filter, pagination.Query) (pagination.Result[TicketCard], error)
	ListMap(context.Context, Filter, *pagination.Query) (MapResult, error)
	FindDetail(context.Context, string) (TicketDetail, error)
	PublicReports(context.Context, string) ([]PublicReport, error)
	PublicReport(context.Context, string) (PublicReport, error)
	PublicProfile(context.Context, string, string, pagination.Query) (Profile, error)
	ListDepartment(context.Context, identity.User, Filter, pagination.Query) (DepartmentList, error)
	IsMarked(context.Context, string, string) (bool, error)
	IsConfirmedReporter(context.Context, string, string) (bool, error)
}
