package application

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

const maxMoveCandidates = 5

type MoveCandidate struct {
	Similarity float64       `json:"similarity"`
	Ticket     TicketSummary `json:"ticket"`
}

type MoveCandidatesResult struct {
	AIStatus   string          `json:"aiStatus"`
	Candidates []MoveCandidate `json:"candidates"`
}

type MoveReportInput struct {
	TargetTicketID string `json:"targetTicketId"`
}

type MoveReportResult struct {
	ReportID           string `json:"reportId"`
	ReportNumber       string `json:"reportNumber"`
	SourceTicketID     string `json:"sourceTicketId"`
	SourceTicketNumber string `json:"sourceTicketNumber"`
	TargetTicketID     string `json:"targetTicketId"`
	TargetTicketNumber string `json:"targetTicketNumber"`
}

type SplitPreviewRequest struct {
	ReportIDs []string `json:"reportIds"`
}

type SplitTicketInput struct {
	ReportIDs               []string            `json:"reportIds"`
	PrimaryLocationReportID string              `json:"primaryLocationReportId"`
	Title                   string              `json:"title"`
	Summary                 string              `json:"summary"`
	CategoryID              string              `json:"categoryId"`
	SeverityFactors         SeverityFactorInput `json:"severityFactors"`
	DepartmentIDs           []string            `json:"departmentIds"`
}

type SplitTicketResult struct {
	SourceTicketID     string `json:"sourceTicketId"`
	SourceTicketNumber string `json:"sourceTicketNumber"`
	NewTicketID        string `json:"newTicketId"`
	NewTicketNumber    string `json:"newTicketNumber"`
	MovedReportCount   int    `json:"movedReportCount"`
}

type SplitPreviewInput struct {
	Reports          []ReevaluationReportInput
	ActiveCategories []MergePreviewCategory
	ActiveDepts      []ReevaluationDepartment
}

type SplitPreview struct {
	MergeTicketsPreview
	SeverityConfidence *float64 `json:"severityConfidence"`
}

type ReassignmentStore interface {
	Snapshot(context.Context, func(context.Context) error) error
	TicketStatus(context.Context, string) (ticket.TicketStatus, error)
	ConfirmedReportCount(context.Context, string) (int, error)
	SelectedConfirmedReports(context.Context, string, []string) ([]report.Report, error)
	SelfReportedTicketIDs(context.Context, string, []string) ([]string, error)
	ReassignReports(context.Context, string, string, []string, time.Time) error
	ActiveSynthesisReferences(context.Context, string) ([]MergePreviewCategory, []ReevaluationDepartment, error)
}

type SplitPreviewer interface {
	PreviewSplitTickets(context.Context, SplitPreviewInput) (SplitPreview, error)
}

func (s *Service) SetReassignment(store ReassignmentStore, previewer SplitPreviewer) {
	s.reassignment = store
	s.splitPreviewer = previewer
}

func (s *Service) ListMoveCandidates(ctx context.Context, actor identity.User, sourceID, reportID string) (MoveCandidatesResult, error) {
	if err := authorize(actor); err != nil {
		return MoveCandidatesResult{}, err
	}
	if s.reassignment == nil {
		return MoveCandidatesResult{}, apperror.Unavailable
	}

	result := MoveCandidatesResult{AIStatus: "UNAVAILABLE", Candidates: []MoveCandidate{}}
	err := s.reassignment.Snapshot(ctx, func(snapshot context.Context) error {
		return s.loadMoveCandidates(snapshot, actor, sourceID, reportID, &result)
	})
	if err != nil {
		return MoveCandidatesResult{}, err
	}
	return result, nil
}

func (s *Service) rankMoveCandidates(
	ctx context.Context, actorID, sourceID string, moved report.Report, run *report.AIAnalysisRun,
) ([]MoveCandidate, error) {
	eligible, err := s.eligibleMoveCandidates(ctx, actorID, sourceID, moved.CampusID)
	if err != nil {
		return nil, err
	}
	ranked := report.RankActiveTickets(moved, run.Keywords, run.Embedding, eligible, maxMoveCandidates)
	results := make([]MoveCandidate, 0, len(ranked))
	if len(ranked) == 0 {
		return results, nil
	}

	ids := make([]string, 0, len(ranked))
	for _, item := range ranked {
		ids = append(ids, item.TicketID)
	}
	rows, _, err := s.queries.Tickets(ctx, actorID, TicketFilter{IDs: ids}, pagination.Query{Page: 1, Size: maxMoveCandidates})
	if err != nil {
		return nil, err
	}
	byID := make(map[string]TicketSummary, len(rows))
	for _, row := range rows {
		if ticket.IsActive(row.Status) && !row.IsSelfReported {
			byID[row.ID] = row
		}
	}
	for _, item := range ranked {
		if row, ok := byID[item.TicketID]; ok {
			results = append(results, MoveCandidate{Similarity: item.Similarity, Ticket: row})
		}
	}
	return results, nil
}

func (s *Service) MoveReport(ctx context.Context, actor identity.User, sourceID, reportID string, in MoveReportInput) (MoveReportResult, error) {
	if err := authorize(actor); err != nil {
		return MoveReportResult{}, err
	}
	if s.reassignment == nil {
		return MoveReportResult{}, apperror.Unavailable
	}
	if err := validateDistinctMergePair(sourceID, in.TargetTicketID); err != nil {
		return MoveReportResult{}, err
	}

	var outcome moveOutcome
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.moveLockedReport(tx, actor, sourceID, reportID, in, &outcome)
	})
	if err != nil {
		return MoveReportResult{}, err
	}
	s.publishThreadChanges(sourceID, outcome.result.TargetTicketID)
	s.dispatchReassignmentRun(ctx, outcome.sourceRun)
	s.dispatchReassignmentRun(ctx, outcome.targetRun)
	s.dispatchTicketEmbed(ctx, outcome.result.SourceTicketID, reportID)
	s.dispatchTicketEmbed(ctx, outcome.result.TargetTicketID, reportID)
	s.dispatchNotification(ctx, outcome.event)
	return outcome.result, nil
}

func (s *Service) lockMoveTickets(ctx context.Context, sourceID, targetID, actorID string) (ticket.Ticket, ticket.Ticket, error) {
	first, second := sourceID, targetID
	if first > second {
		first, second = second, first
	}
	firstTicket, err := s.tickets.Lock(ctx, first)
	if err != nil {
		return firstTicket, ticket.Ticket{}, err
	}
	secondTicket, err := s.tickets.Lock(ctx, second)
	if err != nil {
		return firstTicket, secondTicket, err
	}
	source, target := firstTicket, secondTicket
	if first != sourceID {
		source, target = secondTicket, firstTicket
	}
	if err := s.checkTicketSoD(ctx, source.ID, actorID); err != nil {
		return source, target, err
	}
	if err := s.checkTicketSoD(ctx, target.ID, actorID); err != nil {
		return source, target, err
	}
	if source.CampusID != target.CampusID {
		return source, target, CampusMismatch
	}
	if err := source.RequireActive(); err != nil {
		return source, target, err
	}
	return source, target, target.RequireActive()
}

func (s *Service) selectedSplitReports(ctx context.Context, sourceID string, ids []string) ([]report.Report, error) {
	reports, err := s.reassignment.SelectedConfirmedReports(ctx, sourceID, ids)
	if err != nil {
		return nil, err
	}
	if len(reports) != len(ids) {
		return nil, domain.ErrInvalid
	}
	count, err := s.reassignment.ConfirmedReportCount(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if len(reports) >= count {
		return nil, domain.ErrLastReportRemaining
	}
	return reports, nil
}

func (s *Service) PreviewSplit(ctx context.Context, actor identity.User, sourceID string, in SplitPreviewRequest) (SplitPreview, error) {
	if err := authorize(actor); err != nil {
		return SplitPreview{}, err
	}
	if s.reassignment == nil {
		return SplitPreview{}, apperror.Unavailable
	}
	ids := slices.Clone(in.ReportIDs)
	slices.Sort(ids)
	ids = slices.Compact(ids)
	if len(ids) == 0 {
		return SplitPreview{}, domain.ErrInvalid
	}
	var input SplitPreviewInput
	err := s.reassignment.Snapshot(ctx, func(snapshot context.Context) error {
		if err := s.checkReassignmentSource(snapshot, sourceID, actor.ID); err != nil {
			return err
		}
		selected, err := s.selectedSplitReports(snapshot, sourceID, ids)
		if err != nil {
			return err
		}
		if len(selected) > maxReevalReports || s.splitPreviewer == nil {
			return apperror.Unavailable
		}
		input.Reports = splitEvidence(selected)
		input.ActiveCategories, input.ActiveDepts, err = s.reassignment.ActiveSynthesisReferences(snapshot, selected[0].CampusID)
		return err
	})
	if err != nil {
		return SplitPreview{}, err
	}
	normalized := normalizeReevaluationInput(ReevaluationInput{Reports: input.Reports, ActiveDepartments: input.ActiveDepts})
	if len(normalized.Reports) != len(ids) {
		return SplitPreview{}, apperror.Unavailable
	}
	input.Reports, input.ActiveDepts = normalized.Reports, normalized.ActiveDepartments
	input.ActiveCategories = normalizeSynthesisCategories(input.ActiveCategories)
	out, err := s.splitPreviewer.PreviewSplitTickets(ctx, input)
	if err != nil {
		slog.Warn("ticket split AI preview failed", "source_ticket_id", sourceID, "error", apperror.Diagnostic(err))
		return SplitPreview{}, apperror.Unavailable
	}
	return sanitizeSplitPreview(out, input)
}

func (s *Service) SplitTicket(ctx context.Context, actor identity.User, sourceID string, in SplitTicketInput) (SplitTicketResult, error) {
	if err := authorize(actor); err != nil {
		return SplitTicketResult{}, err
	}
	if s.reassignment == nil {
		return SplitTicketResult{}, apperror.Unavailable
	}
	fields, err := validateSplitFields(in, s.SeverityPolicy(ctx))
	if err != nil {
		return SplitTicketResult{}, err
	}
	outcome := splitOutcome{events: make([]MajorEvent, 0, len(fields.reportIDs))}
	err = s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.splitLockedTicket(tx, actor, sourceID, in, fields, &outcome)
	})
	if err != nil {
		return SplitTicketResult{}, err
	}
	s.publishThreadChanges(sourceID, outcome.result.NewTicketID)
	s.dispatchReassignmentRun(ctx, outcome.run)
	s.dispatchTicketEmbed(ctx, sourceID, in.PrimaryLocationReportID)
	s.dispatchTicketEmbed(ctx, outcome.result.NewTicketID, in.PrimaryLocationReportID)
	s.dispatchNotifications(ctx, outcome.events...)
	return outcome.result, nil
}

func (s *Service) reassignmentReevaluation(ctx context.Context, t ticket.Ticket, reportID string, now time.Time) (TicketAIReevaluation, error) {
	t.ReevaluationRevision++
	t.UpdatedAt = now
	if err := s.tickets.SaveState(ctx, t); err != nil {
		return TicketAIReevaluation{}, err
	}
	return s.createPendingReevaluation(ctx, t.ID, reportID, t.ReevaluationRevision, now)
}

func (s *Service) dispatchReassignmentRun(ctx context.Context, run TicketAIReevaluation) {
	s.dispatchReevaluation(ctx, run.ID, run.TicketID, run.TriggeredByReportID, run.TicketRevision)
}

func (s *Service) appendReassignmentActivity(ctx context.Context, actorID, ticketID string, kind ticket.PublicActivityType, summary string, status *ticket.TicketStatus, now time.Time) error {
	return s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{
		TicketID: ticketID, ActorID: &actorID, ActorRole: "REVIEWER",
		Type: kind, Summary: summary, NewStatus: status, CreatedAt: now,
	})
}

func (s *Service) recordReassignment(ctx context.Context, actor identity.User, sourceID, destinationID, action string, details map[string]any) error {
	if err := s.record(ctx, actor, "TICKET", sourceID, action, details); err != nil {
		return err
	}
	return s.record(ctx, actor, "TICKET", destinationID, action, details)
}

func reportReassigned(source, destination ticket.Ticket, reportID string) MajorEvent {
	return MajorEvent{
		Type: notifications.EventReportReassigned, TicketID: destination.ID, ReportID: reportID,
		PreviousTicketNumber: source.TicketNumber,
	}
}

func (s *Service) checkReassignmentSource(ctx context.Context, sourceID, actorID string) error {
	status, err := s.reassignment.TicketStatus(ctx, sourceID)
	if err != nil {
		return err
	}
	if err := s.checkTicketSoD(ctx, sourceID, actorID); err != nil {
		return err
	}
	if !ticket.IsActive(status) {
		return ticket.ErrFinal
	}
	return nil
}

func (s *Service) eligibleMoveCandidates(ctx context.Context, actorID, sourceID, campusID string) ([]report.ActiveTicketCandidate, error) {
	pool, err := s.matcher.ListActiveMatchCandidates(ctx, campusID)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(pool))
	for _, candidate := range pool {
		if candidate.ID != sourceID {
			ids = append(ids, candidate.ID)
		}
	}
	excludedIDs, err := s.reassignment.SelfReportedTicketIDs(ctx, actorID, ids)
	if err != nil {
		return nil, err
	}
	excluded := make(map[string]bool, len(excludedIDs)+1)
	excluded[sourceID] = true
	for _, id := range excludedIDs {
		excluded[id] = true
	}
	eligible := make([]report.ActiveTicketCandidate, 0, len(ids))
	for _, candidate := range pool {
		if !excluded[candidate.ID] {
			eligible = append(eligible, candidate)
		}
	}
	return eligible, nil
}

func (s *Service) movableConfirmedReport(ctx context.Context, actorID, sourceID, reportID string) (report.Report, error) {
	selected, err := s.reassignment.SelectedConfirmedReports(ctx, sourceID, []string{reportID})
	if err != nil {
		return report.Report{}, err
	}
	if len(selected) != 1 || selected[0].ReportNumber == nil {
		return report.Report{}, report.ErrNotFound
	}
	moved := selected[0]
	if err := domain.CheckReportSoD(actorID, moved.ReporterID); err != nil {
		return report.Report{}, err
	}
	count, err := s.reassignment.ConfirmedReportCount(ctx, sourceID)
	if err != nil {
		return report.Report{}, err
	}
	if count <= 1 {
		return report.Report{}, domain.ErrLastReportUseMerge
	}

	return moved, nil
}

func (s *Service) recordMovedReportActivities(ctx context.Context, actorID string, source, target ticket.Ticket, number string, now time.Time) error {
	if err := s.appendReassignmentActivity(ctx, actorID, source.ID, ticket.ReportDetached, "ย้ายรายงาน "+number+" ออกจากเรื่องนี้", nil, now); err != nil {
		return err
	}
	if err := s.appendReassignmentActivity(ctx, actorID, target.ID, ticket.ReportAttached, "เพิ่มรายงาน "+number+" ในเรื่องนี้", nil, now); err != nil {
		return err
	}
	return nil
}

func (s *Service) auditMovedReport(ctx context.Context, actor identity.User, source, target ticket.Ticket, reportID, number string) error {
	details := map[string]any{
		"reportId": reportID, "reportNumber": number,
		"sourceTicketId": source.ID, "sourceTicketNumber": source.TicketNumber,
		"targetTicketId": target.ID, "targetTicketNumber": target.TicketNumber,
	}
	if err := s.recordReassignment(ctx, actor, source.ID, target.ID, "MOVE_REPORT", details); err != nil {
		return err
	}
	return nil
}

func splitEvidence(selected []report.Report) []ReevaluationReportInput {
	reports := make([]ReevaluationReportInput, 0, len(selected))
	for _, item := range selected {
		title := item.Title
		if item.AIGeneratedTitle != nil && strings.TrimSpace(*item.AIGeneratedTitle) != "" {
			title = *item.AIGeneratedTitle
		}
		reports = append(reports, ReevaluationReportInput{
			ReportID: item.ID, Title: title, Description: item.Description, LocationName: item.Location.Name,
		})
	}
	return reports
}

func sanitizeSplitPreview(out SplitPreview, input SplitPreviewInput) (SplitPreview, error) {
	out.SuggestedTitle = truncateRunes(out.SuggestedTitle, 200)
	out.SuggestedSummary = truncateRunes(out.SuggestedSummary, 5000)
	if out.SuggestedTitle == "" || out.SuggestedSummary == "" || !out.SuggestedSeverity.Valid() {
		return SplitPreview{}, apperror.Unavailable
	}
	if out.SuggestedCategoryID != nil && !slices.ContainsFunc(input.ActiveCategories, func(cat MergePreviewCategory) bool {
		return cat.ID == *out.SuggestedCategoryID
	}) {
		out.SuggestedCategoryID = nil
	}
	out.RecommendedDepartmentIDs = activeReevaluationDepartments(input.ActiveDepts, out.RecommendedDepartmentIDs)
	if out.Keywords == nil {
		out.Keywords = []string{}
	}
	if c := out.SeverityConfidence; c != nil && !(*c >= 0 && *c <= 1) {
		out.SeverityConfidence = nil
	}
	return out, nil
}

type splitFields struct {
	assessment               ticket.SeverityAssessment
	title, summary           string
	reportIDs, departmentIDs []string
}

func validateSplitFields(in SplitTicketInput, policy ticket.SeverityPolicy) (splitFields, error) {
	title, err := domain.RequiredText(in.Title, 200)
	if err != nil {
		return splitFields{}, err
	}
	summary, err := domain.RequiredText(in.Summary, 5000)
	if err != nil {
		return splitFields{}, err
	}
	assessment, err := in.SeverityFactors.assessmentWithPolicy(policy)
	if err != nil || !slices.Contains(in.ReportIDs, in.PrimaryLocationReportID) {
		return splitFields{}, domain.ErrInvalid
	}
	ids := slices.Clone(in.ReportIDs)
	slices.Sort(ids)
	if len(slices.Compact(ids)) != len(in.ReportIDs) {
		return splitFields{}, domain.ErrInvalid
	}
	depts, err := ticket.DistinctDepartments(in.DepartmentIDs)
	if err != nil {
		return splitFields{}, err
	}
	if len(depts) != len(in.DepartmentIDs) {
		return splitFields{}, domain.ErrInvalid
	}

	return splitFields{assessment: assessment, title: title, summary: summary, reportIDs: ids, departmentIDs: depts}, nil
}

func (s *Service) loadSplitPrimary(ctx context.Context, sourceID string, ids []string, primaryID, categoryID string, depts []string) (report.Report, error) {
	selected, err := s.selectedSplitReports(ctx, sourceID, ids)
	if err != nil {
		return report.Report{}, err
	}
	active, err := s.refs.IsActiveCategory(ctx, categoryID)
	if err != nil {
		return report.Report{}, err
	}
	if !active {
		return report.Report{}, domain.ErrCategoryUnavailable
	}
	if err := s.validateDepartments(ctx, depts); err != nil {
		return report.Report{}, err
	}
	primaryIndex := slices.IndexFunc(selected, func(r report.Report) bool { return r.ID == primaryID })
	if primaryIndex < 0 {
		return report.Report{}, domain.ErrInvalid
	}
	primary := selected[primaryIndex]
	return primary, nil
}

func (s *Service) insertSplitTicket(ctx context.Context, actorID string, in SplitTicketInput, fields splitFields, primary report.Report, now time.Time) (ticket.Ticket, error) {
	number, err := s.numbers.NextNumber(ctx, "TKT")
	if err != nil {
		return ticket.Ticket{}, err
	}
	newTicket := ticket.Ticket{
		CampusID: primary.CampusID,
		ID:       uuid.NewString(), TicketNumber: number, Title: fields.title, Summary: fields.summary, Status: ticket.Confirmed,
		CategoryID: in.CategoryID, Location: primary.Location,
		ConfirmedBy: actorID, ConfirmedAt: now, CreatedAt: now, UpdatedAt: now,
	}
	newTicket.SetSeverity(fields.assessment)
	if err := s.tickets.Insert(ctx, newTicket); err != nil {
		return ticket.Ticket{}, err
	}
	for _, id := range fields.departmentIDs {
		if err := s.assignment(ctx, newTicket.ID, id, actorID, now); err != nil {
			return ticket.Ticket{}, err
		}
	}
	return newTicket, nil
}

func (s *Service) recordSplitActivities(ctx context.Context, actorID, sourceID string, target ticket.Ticket, count int, now time.Time) error {
	message := fmt.Sprintf("แยก %d รายงานไปยังเรื่องใหม่", count)
	if err := s.appendReassignmentActivity(ctx, actorID, sourceID, ticket.ReportDetached, message, nil, now); err != nil {
		return err
	}
	message = fmt.Sprintf("สร้างเรื่องจาก %d รายงาน", count)
	if err := s.appendReassignmentActivity(ctx, actorID, target.ID, ticket.TicketConfirmed, message, &target.Status, now); err != nil {
		return err
	}
	return nil
}

func (s *Service) recordSplitAudit(ctx context.Context, actor identity.User, sourceID string, source, newTicket ticket.Ticket, primaryID string, ids []string) error {
	details := map[string]any{
		"sourceTicketId": sourceID, "sourceTicketNumber": source.TicketNumber,
		"newTicketId": newTicket.ID, "newTicketNumber": newTicket.TicketNumber,
		"reportIds": ids, "primaryLocationReportId": primaryID,
		"severity": newTicket.Severity, "severityAssessment": newTicket.SeverityAssessment,
	}
	if err := s.recordReassignment(ctx, actor, sourceID, newTicket.ID, "SPLIT_REPORTS", details); err != nil {
		return err
	}
	return nil
}

func (s *Service) loadMoveCandidates(
	snapshot context.Context, actor identity.User, sourceID, reportID string, result *MoveCandidatesResult,
) error {

	if err := s.checkReassignmentSource(snapshot, sourceID, actor.ID); err != nil {
		return err
	}

	selected, err := s.reassignment.SelectedConfirmedReports(snapshot, sourceID, []string{reportID})
	if err != nil {
		return err
	}
	if len(selected) != 1 {
		return report.ErrNotFound
	}
	moved := selected[0]
	if err := domain.CheckReportSoD(actor.ID, moved.ReporterID); err != nil {
		return err
	}
	if s.matcher == nil {
		return nil
	}
	run, err := s.queries.LatestAnalysis(snapshot, moved.ID)
	if err != nil {
		return err
	}
	if !hasCurrentMatchEvidence(moved, run) {
		return nil
	}
	candidates, err := s.rankMoveCandidates(snapshot, actor.ID, sourceID, moved, run)
	if err != nil {
		return err
	}
	*result = MoveCandidatesResult{AIStatus: "COMPLETED", Candidates: candidates}
	return nil
}

func (s *Service) moveLockedReport(
	tx context.Context, actor identity.User, sourceID, reportID string, in MoveReportInput, outcome *moveOutcome,
) error {

	source, target, err := s.lockMoveTickets(tx, sourceID, in.TargetTicketID, actor.ID)
	if err != nil {
		return err
	}
	moved, err := s.movableConfirmedReport(tx, actor.ID, sourceID, reportID)
	if err != nil {
		return err
	}

	now := s.now().UTC()
	if err := s.reassignment.ReassignReports(tx, source.ID, target.ID, []string{reportID}, now); err != nil {
		return err
	}
	number := *moved.ReportNumber
	if err := s.recordMovedReportActivities(tx, actor.ID, source, target, number, now); err != nil {
		return err
	}
	outcome.sourceRun, err = s.reassignmentReevaluation(tx, source, reportID, now)
	if err != nil {
		return err
	}
	outcome.targetRun, err = s.reassignmentReevaluation(tx, target, reportID, now)
	if err != nil {
		return err
	}
	if err := s.auditMovedReport(tx, actor, source, target, reportID, number); err != nil {
		return err
	}
	outcome.event = reportReassigned(source, target, reportID)
	outcome.result = MoveReportResult{
		ReportID: reportID, ReportNumber: number,
		SourceTicketID: source.ID, SourceTicketNumber: source.TicketNumber,
		TargetTicketID: target.ID, TargetTicketNumber: target.TicketNumber,
	}
	return s.enqueueNotification(tx, outcome.event)
}

func (s *Service) splitLockedTicket(
	tx context.Context, actor identity.User, sourceID string, in SplitTicketInput, fields splitFields, outcome *splitOutcome,
) error {
	ids, depts := fields.reportIDs, fields.departmentIDs
	source, err := s.checkTicket(tx, sourceID, actor.ID)
	if err != nil {
		return err
	}
	primary, err := s.loadSplitPrimary(tx, sourceID, ids, in.PrimaryLocationReportID, in.CategoryID, depts)
	if err != nil {
		return err
	}
	now := s.now().UTC()
	newTicket, err := s.insertSplitTicket(tx, actor.ID, in, fields, primary, now)
	if err != nil {
		return err
	}
	if err := s.reassignment.ReassignReports(tx, sourceID, newTicket.ID, ids, now); err != nil {
		return err
	}
	if err := s.recordSplitActivities(tx, actor.ID, sourceID, newTicket, len(ids), now); err != nil {
		return err
	}
	outcome.run, err = s.reassignmentReevaluation(tx, source, primary.ID, now)
	if err != nil {
		return err
	}
	if err := s.recordSplitAudit(tx, actor, sourceID, source, newTicket, primary.ID, ids); err != nil {
		return err
	}
	for _, id := range ids {
		event := reportReassigned(source, newTicket, id)
		if err := s.enqueueNotification(tx, event); err != nil {
			return err
		}
		outcome.events = append(outcome.events, event)
	}
	outcome.result = SplitTicketResult{
		SourceTicketID: sourceID, SourceTicketNumber: source.TicketNumber,
		NewTicketID: newTicket.ID, NewTicketNumber: newTicket.TicketNumber, MovedReportCount: len(ids),
	}
	return nil
}

type moveOutcome struct {
	result               MoveReportResult
	sourceRun, targetRun TicketAIReevaluation
	event                MajorEvent
}

type splitOutcome struct {
	result SplitTicketResult
	run    TicketAIReevaluation
	events []MajorEvent
}
