package application

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const (
	maxReevalReports        = 50
	maxReevalDepartments    = 50
	maxReevalAssignedDepts  = 20
	maxReevalTitleRunes     = 200
	maxReevalSummaryRune    = 4000
	maxReevalCategoryRunes  = 120
	maxReevalDeptNameRunes  = 120
	maxReevalDeptScopeRunes = 600
	reevalSaveTimeout       = 3 * time.Second
)

type ReevaluationReportInput struct {
	ReportID     string
	Title        string
	Description  string
	LocationName *string
}

type ReevaluationDepartment struct {
	ID                  string
	Name                string
	ResponsibilityScope string
}

type ReevaluationInput struct {
	CampusName            string
	TicketID              string
	TicketTitle           string
	TicketSummary         string
	TicketSeverity        ticket.Severity
	LocationName          *string
	CategoryName          *string
	AssignedDepartmentIDs []string
	Reports               []ReevaluationReportInput
	ActiveDepartments     []ReevaluationDepartment
}

type ReevaluationOutput struct {
	SeverityDetails          ticket.SeverityDetails
	SuggestedTitle           string
	SuggestedSummary         string
	SuggestedSeverity        ticket.Severity
	RecommendedDepartmentIDs []string
	Rationale                *string
	ModelVersion             *string
}

type TicketSummarizer interface {
	SummarizeTicket(ctx context.Context, input ReevaluationInput) (ReevaluationOutput, error)
}

type ReevaluationStore interface {
	OutdateTicketReevaluations(ctx context.Context, ticketIDs ...string) error
	CreatePendingReevaluation(ctx context.Context, run TicketAIReevaluation) error
	LoadReevaluationInput(ctx context.Context, ticketID string, revision int) (ReevaluationInput, bool, error)
	CompleteReevaluation(ctx context.Context, reevalID string, out ReevaluationOutput) (bool, error)
	FailReevaluation(ctx context.Context, reevalID, errMsg string) (bool, error)
	FailStaleReevaluations(ctx context.Context, cutoff time.Time, errMsg string) (int64, error)
	LockReevaluation(ctx context.Context, ticketID, reevalID string) (TicketAIReevaluation, error)
	MarkReevaluationReviewed(ctx context.Context, reevalID, actorID string, reviewedAt time.Time) error
	LatestConfirmedReportID(ctx context.Context, ticketID string) (string, error)
}

type ApplyReevaluationInput struct {
	assessment      *ticket.SeverityAssessment
	Action          string              `json:"action"`
	Title           *string             `json:"title,omitempty"`
	Summary         *string             `json:"summary,omitempty"`
	SeverityFactors SeverityFactorInput `json:"severityFactors,omitempty"`
	DepartmentIDs   []string            `json:"departmentIds,omitempty"`
}

func (s *Service) SetReevaluation(store ReevaluationStore, summarizer TicketSummarizer) {
	s.reevalStore = store
	s.summarizer = summarizer
}

func (s *Service) createPendingReevaluation(ctx context.Context, ticketID, reportID string, revision int, now time.Time) (TicketAIReevaluation, error) {
	run := TicketAIReevaluation{
		TicketID:                 ticketID,
		TriggeredByReportID:      reportID,
		TicketRevision:           revision,
		Status:                   report.AIPending,
		RecommendedDepartmentIDs: []string{},
		CreatedAt:                now,
	}
	if s.reevalStore == nil {
		return run, nil
	}
	run.ID = uuid.NewString()
	if err := s.reevalStore.CreatePendingReevaluation(ctx, run); err != nil {
		return TicketAIReevaluation{}, err
	}
	return run, nil
}

// TriggerReevaluation creates a new revision-pinned Ticket AI re-evaluation run on demand.
func (s *Service) TriggerReevaluation(ctx context.Context, actor identity.User, ticketID string) (TicketAIReevaluation, error) {
	if err := authorize(actor); err != nil {
		return TicketAIReevaluation{}, err
	}
	if s.reevalStore == nil || s.summarizer == nil {
		return TicketAIReevaluation{}, apperror.Unavailable
	}
	var run TicketAIReevaluation
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		t, err := s.checkTicket(tx, ticketID, actor.ID)
		if err != nil {
			return err
		}
		reportID, err := s.reevalStore.LatestConfirmedReportID(tx, t.ID)
		if err != nil {
			return err
		}
		now := s.now().UTC()
		t.ReevaluationRevision++
		t.UpdatedAt = now
		if err := s.tickets.SaveState(tx, t); err != nil {
			return err
		}
		run, err = s.createPendingReevaluation(tx, t.ID, reportID, t.ReevaluationRevision, now)
		if err != nil {
			return err
		}
		return s.record(tx, actor, "TICKET", t.ID, "TRIGGER_REEVALUATION", map[string]any{
			"reevaluationId": run.ID,
			"ticketRevision": run.TicketRevision,
		})
	})
	if err != nil {
		return TicketAIReevaluation{}, err
	}
	s.dispatchReevaluation(ctx, run.ID, run.TicketID, run.TriggeredByReportID, run.TicketRevision)
	return run, nil
}

// ApplyReevaluation applies or dismisses the latest completed Ticket AI re-evaluation under row lock.
func (s *Service) ApplyReevaluation(ctx context.Context, actor identity.User, ticketID, reevalID string, in ApplyReevaluationInput) (DepartmentResult, error) {
	if err := authorize(actor); err != nil {
		return DepartmentResult{}, err
	}
	if in.Action != "apply" && in.Action != "dismiss" {
		return DepartmentResult{}, domain.ErrInvalid
	}
	if in.SeverityFactors != (SeverityFactorInput{}) {
		assessment, err := in.SeverityFactors.assessmentWithPolicy(s.SeverityPolicy(ctx))
		if err != nil {
			return DepartmentResult{}, err
		}
		in.assessment = &assessment
	}
	if s.reevalStore == nil {
		return DepartmentResult{}, apperror.Unavailable
	}

	var (
		result            DepartmentResult
		applied           bool
		triggeredReportID string
	)
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.reviewLockedReevaluation(tx, actor, ticketID, reevalID, in, &result, &applied, &triggeredReportID)
	})
	if err != nil {
		return DepartmentResult{}, err
	}
	if applied {
		s.publishThreadChanges(ticketID)
	}
	if applied && result.Status == ticket.Resolved {
		s.wakeThreadPurger()
		s.dispatchNotification(ctx, MajorEvent{Type: notifications.Resolved, TicketID: ticketID})
	} else if applied {
		s.dispatchTicketEmbed(ctx, ticketID, triggeredReportID)
	}
	return result, nil
}

func (s *Service) dismissReevaluation(
	ctx context.Context, actor identity.User, ticketID, reevalID string, revision int, now time.Time,
) error {
	if err := s.reevalStore.MarkReevaluationReviewed(ctx, reevalID, actor.ID, now); err != nil {
		return err
	}
	if err := s.record(ctx, actor, "TICKET", ticketID, "DISMISS_REEVALUATION", map[string]any{
		"reevaluationId": reevalID, "ticketRevision": revision,
	}); err != nil {
		return err
	}
	return nil
}

func (s *Service) applyFreshReevaluation(
	ctx context.Context, actor identity.User, t *ticket.Ticket, reevalID string, reeval TicketAIReevaluation,
	in ApplyReevaluationInput, now time.Time,
) error {
	nextTitle, nextSummary, assessment, nextDepts, err := s.resolveApplyFields(ctx, t, reeval, in)
	if err != nil {
		return err
	}
	before := map[string]any{
		"title": t.Title, "summary": t.Summary, "severity": t.Severity, "severityAssessment": t.SeverityAssessment,
	}
	if _, err := s.applyDepartmentReplacement(ctx, actor, t, nextDepts, now); err != nil {
		return err
	}
	t.Title = nextTitle
	t.Summary = nextSummary
	t.SetSeverity(assessment)
	t.UpdatedAt = now
	if err := s.tickets.SaveState(ctx, *t); err != nil {
		return err
	}
	if err := s.reevalStore.MarkReevaluationReviewed(ctx, reevalID, actor.ID, now); err != nil {
		return err
	}
	if err := s.record(ctx, actor, "TICKET", t.ID, "APPLY_REEVALUATION", map[string]any{
		"reevaluationId": reevalID,
		"ticketRevision": reeval.TicketRevision,
		"before":         before,
		"after": map[string]any{
			"title": t.Title, "summary": t.Summary, "severity": t.Severity, "severityAssessment": t.SeverityAssessment, "departmentIds": nextDepts,
		},
	}); err != nil {
		return err
	}
	return nil
}

func (s *Service) resolveApplyFields(ctx context.Context, t *ticket.Ticket, reeval TicketAIReevaluation, in ApplyReevaluationInput) (string, string, ticket.SeverityAssessment, []string, error) {
	rawTitle := reevaluationValue(in.Title, reeval.SuggestedTitle, t.Title)
	nextTitle, err := domain.RequiredText(rawTitle, 200)
	if err != nil {
		return "", "", ticket.SeverityAssessment{}, nil, err
	}

	rawSummary := reevaluationValue(in.Summary, reeval.SuggestedSummary, t.Summary)
	nextSummary, err := domain.RequiredText(rawSummary, 5000)
	if err != nil {
		return "", "", ticket.SeverityAssessment{}, nil, err
	}

	assessment, err := reevaluationAssessment(reeval, in.assessment, s.SeverityPolicy(ctx))
	if err != nil {
		return "", "", ticket.SeverityAssessment{}, nil, err
	}

	nextDepts, err := s.reevaluationDepartmentIDs(ctx, t.ID, in.DepartmentIDs, reeval.RecommendedDepartmentIDs)
	if err != nil {
		return "", "", ticket.SeverityAssessment{}, nil, err
	}
	distinctDepts, err := ticket.DistinctDepartments(nextDepts)
	if err != nil {
		return "", "", ticket.SeverityAssessment{}, nil, err
	}
	return nextTitle, nextSummary, assessment, distinctDepts, nil
}

// FailStaleReevaluations sweeps pending re-evaluations older than cutoff to FAILED.
func reevaluationValue[T any](reviewed, suggested *T, current T) T {
	if reviewed != nil {
		return *reviewed
	}
	if suggested != nil {
		return *suggested
	}
	return current
}

func (s *Service) reevaluationDepartmentIDs(ctx context.Context, id string, requested, suggested []string) ([]string, error) {
	if requested != nil {
		return requested, nil
	}
	if len(suggested) > 0 {
		return suggested, nil
	}
	current, err := s.tickets.Assignments(ctx, id)
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, assignment := range current {
		ids = append(ids, assignment.DepartmentID)
	}
	return ids, nil
}

func (s *Service) FailStaleReevaluations(ctx context.Context) (int64, error) {
	if s.reevalStore == nil {
		return 0, nil
	}
	cutoff := s.now().UTC().Add(-2 * time.Minute)
	return s.reevalStore.FailStaleReevaluations(ctx, cutoff, "AI ticket re-evaluation timed out before completion.")
}

func (s *Service) runReevaluation(ctx context.Context, reevalID, ticketID string, revision int) {
	if s.reevalStore == nil || reevalID == "" {
		return
	}
	if s.summarizer == nil {
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "AI ticket re-evaluation service unavailable.")
		return
	}
	input, eligible, err := s.reevalStore.LoadReevaluationInput(ctx, ticketID, revision)
	if err != nil {
		slog.Warn("load ticket re-evaluation input failed", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "Unable to load ticket context for AI re-evaluation.")
		return
	}
	if !eligible {
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "Ticket is no longer active or superseded by a newer revision.")
		return
	}
	input = normalizeReevaluationInput(input)
	if len(input.Reports) == 0 {
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "Ticket has no valid reports for AI re-evaluation.")
		return
	}
	out, err := s.summarizer.SummarizeTicket(ctx, input)
	if err != nil {
		slog.Warn("ticket re-evaluation AI failed", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "AI ticket re-evaluation service unavailable or timed out.")
		return
	}
	out.SuggestedTitle = truncateRunes(out.SuggestedTitle, maxReevalTitleRunes)
	out.SuggestedSummary = truncateRunes(out.SuggestedSummary, maxReevalSummaryRune)
	if out.SuggestedTitle == "" || out.SuggestedSummary == "" || !out.SuggestedSeverity.Valid() {
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "AI returned incomplete ticket re-evaluation fields.")
		return
	}
	out.RecommendedDepartmentIDs = activeReevaluationDepartments(input.ActiveDepartments, out.RecommendedDepartmentIDs)

	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), reevalSaveTimeout)
	defer cancel()
	updated, err := s.reevalStore.CompleteReevaluation(saveCtx, reevalID, out)
	if err != nil {
		slog.Error("persist completed ticket re-evaluation", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
		s.failReevaluationRun(ctx, reevalID, ticketID, revision, "Failed to persist ticket AI re-evaluation results.")
		return
	}
	if !updated {
		return
	}
	s.recordAIRunAudit(saveCtx, reevalID, "REEVALUATE_COMPLETED", map[string]any{
		"ticketId":       ticketID,
		"ticketRevision": revision,
		"modelVersion":   out.ModelVersion,
		"severity":       out.SuggestedSeverity,
	})
}

func (s *Service) failReevaluationRun(ctx context.Context, reevalID, ticketID string, revision int, message string) {
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), reevalSaveTimeout)
	defer cancel()
	updated, err := s.reevalStore.FailReevaluation(saveCtx, reevalID, message)
	if err != nil {
		slog.Error("persist failed ticket re-evaluation", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
		return
	}
	if !updated {
		return
	}
	s.recordAIRunAudit(saveCtx, reevalID, "REEVALUATE_FAILED", map[string]any{
		"ticketId":       ticketID,
		"ticketRevision": revision,
		"errorMessage":   message,
	})
}

func (s *Service) recordAIRunAudit(ctx context.Context, reevalID, action string, details map[string]any) {
	if s.audit == nil {
		return
	}
	if err := s.audit.Record(ctx, audit.Entry{
		EntityType: "AI_RUN",
		EntityID:   reevalID,
		Action:     action,
		ActorType:  "AI_SERVICE",
		Details:    details,
	}); err != nil {
		slog.Warn("record ticket re-evaluation audit log", "reeval_id", reevalID, "action", action, "error", apperror.Diagnostic(err))
	}
}

func normalizeMergeOrReevalDeptIDs(rawIDs []string) []string {
	assigned := make([]string, 0, min(len(rawIDs), maxReevalAssignedDepts))
	for _, rawID := range rawIDs {
		id := strings.TrimSpace(rawID)
		if id == "" || utf8.RuneCountInString(id) > 64 || slices.Contains(assigned, id) {
			continue
		}
		assigned = append(assigned, id)
		if len(assigned) == maxReevalAssignedDepts {
			break
		}
	}
	return assigned
}

func normalizeActiveDepartmentsList(rawDepts []ReevaluationDepartment) []ReevaluationDepartment {
	deptLimit := min(len(rawDepts), maxReevalDepartments)
	deptsIn := make([]ReevaluationDepartment, 0, deptLimit)
	for _, dept := range rawDepts[:deptLimit] {
		id := strings.TrimSpace(dept.ID)
		name := truncateRunes(dept.Name, maxReevalDeptNameRunes)
		if id == "" || utf8.RuneCountInString(id) > 64 || name == "" {
			continue
		}
		scope := truncateRunes(dept.ResponsibilityScope, maxReevalDeptScopeRunes)
		if scope == "" {
			scope = name
		}
		deptsIn = append(deptsIn, ReevaluationDepartment{
			ID:                  id,
			Name:                name,
			ResponsibilityScope: scope,
		})
	}
	return deptsIn
}

func normalizeReevaluationInput(input ReevaluationInput) ReevaluationInput {
	input.TicketTitle = truncateRunes(input.TicketTitle, maxReevalTitleRunes)
	input.TicketSummary = truncateRunes(input.TicketSummary, maxReevalSummaryRune)
	input.LocationName = truncateOptionalRunes(input.LocationName, maxReevalTitleRunes)
	input.CategoryName = truncateOptionalRunes(input.CategoryName, maxReevalCategoryRunes)
	input.AssignedDepartmentIDs = normalizeMergeOrReevalDeptIDs(input.AssignedDepartmentIDs)

	reportLimit := min(len(input.Reports), maxReevalReports)
	reportsIn := make([]ReevaluationReportInput, 0, reportLimit)
	for _, rep := range input.Reports[:reportLimit] {
		desc := truncateRunes(rep.Description, maxReevalSummaryRune)
		title := truncateRunes(rep.Title, maxReevalTitleRunes)
		if title == "" {
			title = truncateRunes(desc, maxReevalTitleRunes)
		}
		if title == "" || desc == "" {
			continue
		}
		reportsIn = append(reportsIn, ReevaluationReportInput{
			ReportID:     truncateRunes(rep.ReportID, 128),
			Title:        title,
			Description:  desc,
			LocationName: truncateOptionalRunes(rep.LocationName, maxReevalTitleRunes),
		})
	}
	input.Reports = reportsIn
	input.ActiveDepartments = normalizeActiveDepartmentsList(input.ActiveDepartments)
	return input
}

func truncateOptionalRunes(value *string, maxRunes int) *string {
	if value == nil {
		return nil
	}
	clean := truncateRunes(*value, maxRunes)
	if clean == "" {
		return nil
	}
	return &clean
}

func truncateRunes(value string, maxRunes int) string {
	clean := strings.TrimSpace(value)
	if maxRunes <= 0 || utf8.RuneCountInString(clean) <= maxRunes {
		return clean
	}
	return strings.TrimSpace(string([]rune(clean)[:maxRunes]))
}

func activeReevaluationDepartments(departments []ReevaluationDepartment, recommended []string) []string {
	activeDeptSet := make(map[string]struct{}, len(departments))
	for _, dept := range departments {
		activeDeptSet[dept.ID] = struct{}{}
	}
	validDepts := make([]string, 0, len(recommended))
	for _, id := range recommended {
		if _, ok := activeDeptSet[id]; ok && !slices.Contains(validDepts, id) {
			validDepts = append(validDepts, id)
		}
	}
	return validDepts

}

func (s *Service) reviewLockedReevaluation(
	tx context.Context, actor identity.User, ticketID, reevalID string, in ApplyReevaluationInput,
	result *DepartmentResult, applied *bool, triggeredReportID *string,
) error {

	t, err := s.checkTicket(tx, ticketID, actor.ID)
	if err != nil {
		return err
	}
	reeval, err := s.reevalStore.LockReevaluation(tx, ticketID, reevalID)
	if err != nil {
		return err
	}
	if reeval.IsReviewed || reeval.IsOutdated || reeval.TicketRevision != t.ReevaluationRevision {
		return domain.ErrStaleReevaluation
	}
	now := s.now().UTC()
	if in.Action == "dismiss" {
		if err := s.dismissReevaluation(tx, actor, t.ID, reevalID, reeval.TicketRevision, now); err != nil {
			return err
		}
		*result = DepartmentResult{TicketID: t.ID, Status: t.Status, ResolvedAt: t.ResolvedAt}
		return nil
	}
	if reeval.Status != report.AICompleted {
		return report.ErrTransition
	}

	if err := s.applyFreshReevaluation(tx, actor, &t, reevalID, reeval, in, now); err != nil {
		return err
	}
	*applied = true
	*triggeredReportID = reeval.TriggeredByReportID
	*result = DepartmentResult{TicketID: t.ID, Status: t.Status, ResolvedAt: t.ResolvedAt}
	if t.Status == ticket.Resolved {
		return s.enqueueNotification(tx, MajorEvent{Type: notifications.Resolved, TicketID: t.ID})
	}
	return nil
}
