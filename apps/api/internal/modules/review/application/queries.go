package application

import (
	"context"
	"log/slog"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type Location struct {
	LocationID   *string  `json:"locationId"`
	LocationName *string  `json:"locationName"`
	DetailNote   *string  `json:"detailNote"`
	Lat          *float64 `json:"lat"`
	Lng          *float64 `json:"lng"`
}

type Image struct {
	ID         string `json:"id"`
	FileName   string `json:"fileName"`
	MimeType   string `json:"mimeType"`
	SizeBytes  int    `json:"sizeBytes"`
	SortOrder  int    `json:"sortOrder"`
	PreviewURL string `json:"previewUrl"`
}

type ReportEntry struct {
	CampusID         string    `json:"campusId"`
	ID               string    `json:"id"`
	ReportNumber     string    `json:"reportNumber"`
	Version          int       `json:"version"`
	Title            string    `json:"title"`
	AIGeneratedTitle *string   `json:"aiGeneratedTitle"`
	Description      string    `json:"description"`
	Location         Location  `json:"location"`
	Images           []Image   `json:"images"`
	ReporterUsername string    `json:"reporterUsername"`
	SubmittedAt      time.Time `json:"submittedAt"`
}

type AIAnalysisRun struct {
	ID                       string                         `json:"id"`
	ReportID                 string                         `json:"reportId"`
	ReportVersion            int                            `json:"reportVersion"`
	Status                   report.AIAnalysisStatus        `json:"status"`
	IsOutdated               bool                           `json:"isOutdated"`
	SuggestedCategoryID      *string                        `json:"suggestedCategoryId"`
	CategoryConfidence       *int                           `json:"categoryConfidence"`
	CategoryReason           *string                        `json:"categoryReason"`
	AlternativeCategoryID    *string                        `json:"alternativeCategoryId"`
	SuggestedSeverity        *string                        `json:"suggestedSeverity"`
	SeverityRationale        *string                        `json:"severityRationale"`
	SeverityDetails          *report.SeverityDetails        `json:"severityDetails"`
	RecommendedDepartmentIDs []string                       `json:"recommendedDepartmentIds"`
	RecommendedDepartments   []report.RecommendedDepartment `json:"recommendedDepartments"`
	Keywords                 []string                       `json:"keywords"`
	MatchDecision            *report.AIMatchDecision        `json:"matchDecision"`
	CandidateTicketID        *string                        `json:"candidateTicketId"`
	CandidateSimilarity      *int                           `json:"candidateSimilarity"`
	SimilarCandidates        []report.SimilarCandidate      `json:"similarCandidates"`
	ModelVersion             *string                        `json:"modelVersion"`
	ErrorMessage             *string                        `json:"errorMessage"`
	CreatedAt                time.Time                      `json:"createdAt"`
	UpdatedAt                time.Time                      `json:"updatedAt"`
}

func ToAIAnalysisRun(run report.AIAnalysisRun) *AIAnalysisRun {
	depts := run.RecommendedDepartments
	if depts == nil {
		depts = []report.RecommendedDepartment{}
	}
	keywords := run.Keywords
	if keywords == nil {
		keywords = []string{}
	}
	similar := run.SimilarCandidates
	if similar == nil {
		similar = []report.SimilarCandidate{}
	}
	return &AIAnalysisRun{
		ID:                       run.ID,
		ReportID:                 run.ReportID,
		ReportVersion:            run.ReportVersion,
		Status:                   run.Status,
		IsOutdated:               run.IsOutdated,
		SuggestedCategoryID:      run.SuggestedCategoryID,
		CategoryConfidence:       run.CategoryConfidence,
		CategoryReason:           run.CategoryReason,
		AlternativeCategoryID:    run.AlternativeCategoryID,
		SuggestedSeverity:        run.SuggestedSeverity,
		SeverityRationale:        run.SeverityRationale,
		SeverityDetails:          run.SeverityDetails,
		RecommendedDepartmentIDs: run.DepartmentIDs(),
		RecommendedDepartments:   depts,
		Keywords:                 keywords,
		MatchDecision:            run.MatchDecision,
		CandidateTicketID:        run.CandidateTicketID,
		CandidateSimilarity:      run.CandidateSimilarity,
		SimilarCandidates:        similar,
		ModelVersion:             run.ModelVersion,
		ErrorMessage:             run.ErrorMessage,
		CreatedAt:                run.CreatedAt.UTC(),
		UpdatedAt:                run.UpdatedAt.UTC(),
	}
}

type QueueItem struct {
	ReportEntry
	UpdatedAt                   time.Time      `json:"updatedAt"`
	IsSelfReported              bool           `json:"isSelfReported"`
	RequestedTargetTicketID     *string        `json:"requestedTargetTicketId"`
	RequestedTargetTicketNumber *string        `json:"requestedTargetTicketNumber"`
	LatestAiRun                 *AIAnalysisRun `json:"latestAiRun"`
}

type QueueCounts struct {
	PendingCount      int64 `json:"pendingCount"`
	ReviewableCount   int64 `json:"reviewableCount"`
	ActiveTicketCount int64 `json:"activeTicketCount"`
}

type QueueResult struct {
	pagination.Result[QueueItem]
	Counts QueueCounts `json:"counts"`
}

type TicketDepartment struct {
	DepartmentID   string     `json:"departmentId"`
	Name           string     `json:"name"`
	AssignedBy     string     `json:"assignedBy"`
	AssignedAt     time.Time  `json:"assignedAt"`
	IsCompleted    bool       `json:"isCompleted"`
	CompletedBy    *string    `json:"completedBy"`
	CompletedAt    *time.Time `json:"completedAt"`
	CompletionNote *string    `json:"completionNote"`
}

type PublicActivity struct {
	ID             string                      `json:"id"`
	Type           ticket.PublicActivityType   `json:"type"`
	ActorRole      string                      `json:"actorRole"`
	DepartmentID   *string                     `json:"departmentId"`
	DepartmentName *string                     `json:"departmentName"`
	OldStatus      *ticket.TicketStatus        `json:"oldStatus"`
	NewStatus      *ticket.TicketStatus        `json:"newStatus"`
	Summary        string                      `json:"summary"`
	CreatedAt      time.Time                   `json:"createdAt"`
	EvidenceImages []media.PublicEvidenceImage `json:"evidenceImages"`
}

type TicketAIReevaluation struct {
	SeverityDetails          *ticket.SeverityDetails `json:"severityDetails"`
	ID                       string                  `json:"id"`
	TicketID                 string                  `json:"ticketId"`
	TriggeredByReportID      string                  `json:"triggeredByReportId"`
	TicketRevision           int                     `json:"ticketRevision"`
	Status                   report.AIAnalysisStatus `json:"status"`
	IsOutdated               bool                    `json:"isOutdated"`
	SuggestedTitle           *string                 `json:"suggestedTitle"`
	SuggestedSummary         *string                 `json:"suggestedSummary"`
	SuggestedSeverity        *ticket.Severity        `json:"suggestedSeverity"`
	RecommendedDepartmentIDs []string                `json:"recommendedDepartmentIds"`
	Rationale                *string                 `json:"rationale"`
	ModelVersion             *string                 `json:"modelVersion"`
	ErrorMessage             *string                 `json:"errorMessage"`
	IsReviewed               bool                    `json:"isReviewed"`
	CreatedAt                time.Time               `json:"createdAt"`
}

type TicketSummary struct {
	CampusID             string                    `json:"campusId"`
	SeverityAssessment   ticket.SeverityAssessment `json:"severityAssessment"`
	ID                   string                    `json:"id"`
	TicketNumber         string                    `json:"ticketNumber"`
	Title                string                    `json:"title"`
	Summary              string                    `json:"summary"`
	Status               ticket.TicketStatus       `json:"status"`
	Severity             ticket.Severity           `json:"severity"`
	CategoryID           string                    `json:"categoryId"`
	CategoryName         string                    `json:"categoryName"`
	Location             Location                  `json:"location"`
	Departments          []TicketDepartment        `json:"departments"`
	ConfirmedReportCount int64                     `json:"confirmedReportCount"`
	IsSelfReported       bool                      `json:"isSelfReported"`
	ThumbnailURL         *string                   `json:"thumbnailUrl"`
	ConfirmedAt          time.Time                 `json:"confirmedAt"`
	PendingReevaluation  *TicketAIReevaluation     `json:"pendingReevaluation"`
}

type TicketDetail struct {
	TicketSummary
	Reports              []ReportEntry    `json:"reports"`
	PublicActivities     []PublicActivity `json:"publicActivities"`
	ReevaluationRevision int              `json:"reevaluationRevision"`
	ResolvedAt           *time.Time       `json:"resolvedAt"`
	ResolutionSummary    *string          `json:"resolutionSummary"`
}

type QueueFilter struct{ Search, ReportNumber, AIStatus, CampusID string }
type TicketFilter struct {
	CampusID string
	IDs      []string
	Search   string
	Status   ticket.TicketStatus
	Severity ticket.Severity
}

type QueryStore interface {
	Queue(context.Context, string, QueueFilter, pagination.Query) ([]QueueItem, int64, error)
	Counts(context.Context, string) (QueueCounts, error)
	Tickets(context.Context, string, TicketFilter, pagination.Query) ([]TicketSummary, int64, error)
	Ticket(context.Context, string, string) (TicketDetail, error)
	ConfirmedReporterIDs(context.Context, string) ([]string, error)
	RequireTicketCampus(context.Context, string, string) error
	LatestAnalysis(context.Context, string) (*report.AIAnalysisRun, error)
}

func (s *Service) ListQueue(ctx context.Context, actor identity.User, filter QueueFilter, page pagination.Query) (QueueResult, error) {
	if err := authorize(actor); err != nil {
		return QueueResult{}, err
	}
	if filter.CampusID != "" && !actor.CanReviewCampus(filter.CampusID) {
		return QueueResult{}, apperror.Forbidden
	}
	rows, total, err := s.queries.Queue(ctx, actor.ID, filter, page)
	if err != nil {
		return QueueResult{}, err
	}
	if filter.ReportNumber != "" && len(rows) == 1 {
		if rows[0].IsSelfReported {
			return QueueResult{}, domain.ErrSoD
		}
		if s.matcher != nil {
			s.refreshLiveMatch(ctx, &rows[0])
		}
	}
	counts, err := s.queries.Counts(ctx, actor.ID)
	return QueueResult{pagination.New(page, rows, total), counts}, err
}

func (s *Service) refreshLiveMatch(ctx context.Context, item *QueueItem) {
	if item == nil || item.LatestAiRun == nil ||
		item.LatestAiRun.IsOutdated ||
		item.LatestAiRun.ReportVersion != item.Version ||
		item.LatestAiRun.Status != report.AICompleted {
		return
	}
	run, err := s.queries.LatestAnalysis(ctx, item.ID)
	if err != nil {
		slog.Warn("load full AI run for live similarity refresh", "report_id", item.ID, "error", apperror.Diagnostic(err))
		return
	}
	domainReport := report.Report{
		CampusID:    item.CampusID,
		ID:          item.ID,
		Version:     item.Version,
		Title:       item.Title,
		Description: item.Description,
		Location: report.Location{
			ID:         item.Location.LocationID,
			Name:       item.Location.LocationName,
			DetailNote: item.Location.DetailNote,
			Lat:        item.Location.Lat,
			Lng:        item.Location.Lng,
		},
	}
	outcome, ok := s.recomputeMatch(ctx, domainReport, run)
	if !ok {
		return
	}
	applyMatchOutcome(item.LatestAiRun, outcome)
}

func applyMatchOutcome(run *AIAnalysisRun, outcome report.MatchOutcome) {
	if run == nil {
		return
	}
	decision := outcome.Decision
	run.MatchDecision = &decision
	run.CandidateTicketID = outcome.CandidateTicketID
	run.CandidateSimilarity = outcome.CandidateSimilarity
	run.SimilarCandidates = outcome.SimilarCandidates
}

func applyDomainMatchOutcome(run *report.AIAnalysisRun, outcome report.MatchOutcome) {
	if run == nil {
		return
	}
	decision := outcome.Decision
	run.MatchDecision = &decision
	run.CandidateTicketID = outcome.CandidateTicketID
	run.CandidateSimilarity = outcome.CandidateSimilarity
	run.SimilarCandidates = outcome.SimilarCandidates
}

func hasCurrentMatchEvidence(r report.Report, run *report.AIAnalysisRun) bool {
	return run != nil && !run.IsOutdated && run.ReportVersion == r.Version &&
		run.Status == report.AICompleted && run.Embedding.Valid()
}

func (s *Service) recomputeMatch(ctx context.Context, r report.Report, run *report.AIAnalysisRun) (report.MatchOutcome, bool) {
	if s.matcher == nil || !hasCurrentMatchEvidence(r, run) {
		return report.MatchOutcome{}, false
	}
	candidates, err := s.matcher.ListActiveMatchCandidates(ctx, r.CampusID)
	if err != nil {
		slog.Warn("load active tickets for live similarity refresh", "report_id", r.ID, "error", apperror.Diagnostic(err))
		return report.MatchOutcome{}, false
	}
	return report.MatchActiveTickets(r, run.Keywords, run.Embedding, candidates), true
}

func (s *Service) ListTickets(ctx context.Context, actor identity.User, filter TicketFilter, page pagination.Query) (pagination.Result[TicketSummary], error) {
	if err := authorize(actor); err != nil {
		return pagination.Result[TicketSummary]{}, err
	}
	if filter.CampusID != "" && !actor.CanReviewCampus(filter.CampusID) {
		return pagination.Result[TicketSummary]{}, apperror.Forbidden
	}
	rows, total, err := s.queries.Tickets(ctx, actor.ID, filter, page)
	return pagination.New(page, rows, total), err
}

func (s *Service) GetTicket(ctx context.Context, actor identity.User, number string) (TicketDetail, error) {
	if err := authorize(actor); err != nil {
		return TicketDetail{}, err
	}
	detail, err := s.queries.Ticket(ctx, actor.ID, number)
	if err != nil {
		return TicketDetail{}, err
	}
	if detail.IsSelfReported {
		return TicketDetail{}, domain.ErrSoD
	}
	return detail, nil
}
