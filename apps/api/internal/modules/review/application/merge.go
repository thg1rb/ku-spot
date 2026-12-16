package application

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type MergeTicketContext struct {
	CampusID      string
	CampusName    string
	ID            string
	TicketNumber  string
	Title         string
	Summary       string
	Status        ticket.TicketStatus
	CategoryID    string
	CategoryName  string
	Severity      ticket.Severity
	LocationName  *string
	DepartmentIDs []string
}

type MergePreviewCategory struct {
	ID          string
	Name        string
	Description string
}

type MergePreviewInput struct {
	Source           MergeTicketContext
	Target           MergeTicketContext
	ActiveCategories []MergePreviewCategory
	ActiveDepts      []ReevaluationDepartment
}

type MergeTicketsPreview struct {
	SeverityDetails          ticket.SeverityDetails `json:"severityDetails"`
	SuggestedTitle           string                 `json:"suggestedTitle"`
	SuggestedSummary         string                 `json:"suggestedSummary"`
	SuggestedCategoryID      *string                `json:"suggestedCategoryId"`
	SuggestedSeverity        ticket.Severity        `json:"suggestedSeverity"`
	RecommendedDepartmentIDs []string               `json:"recommendedDepartmentIds"`
	Keywords                 []string               `json:"keywords"`
	Rationale                *string                `json:"rationale"`
	ModelVersion             *string                `json:"modelVersion"`
}

type PreviewMergeInput struct {
	SourceTicketID string `json:"sourceTicketId"`
	TargetTicketID string `json:"targetTicketId"`
}

type MergeTicketsInput struct {
	SourceTicketID  string              `json:"sourceTicketId"`
	TargetTicketID  string              `json:"targetTicketId"`
	Title           string              `json:"title"`
	Summary         string              `json:"summary"`
	CategoryID      string              `json:"categoryId"`
	SeverityFactors SeverityFactorInput `json:"severityFactors"`
	assessment      ticket.SeverityAssessment
	DepartmentIDs   []string `json:"departmentIds"`
}

type MergeTicketsResult struct {
	SourceTicketID     string              `json:"sourceTicketId"`
	SourceTicketNumber string              `json:"sourceTicketNumber"`
	TargetTicketID     string              `json:"targetTicketId"`
	TargetTicketNumber string              `json:"targetTicketNumber"`
	TargetStatus       ticket.TicketStatus `json:"targetStatus"`
	MovedReportCount   int64               `json:"movedReportCount"`
	MovedAffectedCount int64               `json:"movedAffectedCount"`
}

type TicketMerger interface {
	MergeTickets(ctx context.Context, input MergePreviewInput) (MergeTicketsPreview, error)
}

type ObjectDeleter interface {
	DeleteObjects(ctx context.Context, keys []string)
}

type MergeStore interface {
	LoadMergePreview(ctx context.Context, sourceID, targetID string) (MergeTicketContext, MergeTicketContext, []MergePreviewCategory, []ReevaluationDepartment, error)
	TransferConfirmedReports(ctx context.Context, sourceID, targetID string) (int64, error)
	MergeAffectedUsers(ctx context.Context, sourceID, targetID string) (int64, error)
	OutdateTicketReevaluations(ctx context.Context, ticketIDs ...string) error
	DeleteSourceTicket(ctx context.Context, sourceID, targetID string) ([]string, error)
}

func (s *Service) SetMerger(store MergeStore, merger TicketMerger, deleter ObjectDeleter) {
	s.mergeStore = store
	s.merger = merger
	s.objectDeleter = deleter
}

func validateDistinctMergePair(sourceID, targetID string) error {
	if sourceID == "" || targetID == "" || sourceID == targetID {
		return domain.ErrInvalid
	}
	return nil
}

func normalizeSynthesisCategories(activeCats []MergePreviewCategory) []MergePreviewCategory {
	const (
		maxMergeCategories    = 50
		maxMergeCategoryDescr = 400
	)
	catLimit := min(len(activeCats), maxMergeCategories)
	normalizedCats := make([]MergePreviewCategory, 0, catLimit)
	for _, cat := range activeCats[:catLimit] {
		id := strings.TrimSpace(cat.ID)
		name := truncateRunes(cat.Name, maxReevalCategoryRunes)
		if id == "" || utf8.RuneCountInString(id) > 64 || name == "" {
			continue
		}
		normalizedCats = append(normalizedCats, MergePreviewCategory{
			ID:          id,
			Name:        name,
			Description: truncateRunes(cat.Description, maxMergeCategoryDescr),
		})
	}
	return normalizedCats
}

// PreviewMerge validates two distinct active tickets and requests advisory synthesis from apps/ai without mutating state.
func (s *Service) PreviewMerge(ctx context.Context, actor identity.User, in PreviewMergeInput) (MergeTicketsPreview, error) {
	if err := authorize(actor); err != nil {
		return MergeTicketsPreview{}, err
	}
	if err := validateDistinctMergePair(in.SourceTicketID, in.TargetTicketID); err != nil {
		return MergeTicketsPreview{}, err
	}
	if s.mergeStore == nil || s.merger == nil {
		return MergeTicketsPreview{}, apperror.Unavailable
	}
	source, target, activeCats, activeDepts, err := s.mergeStore.LoadMergePreview(ctx, in.SourceTicketID, in.TargetTicketID)
	if err != nil {
		return MergeTicketsPreview{}, err
	}
	if err := s.checkTicketSoD(ctx, source.ID, actor.ID); err != nil {
		return MergeTicketsPreview{}, err
	}
	if err := s.checkTicketSoD(ctx, target.ID, actor.ID); err != nil {
		return MergeTicketsPreview{}, err
	}

	if !ticket.IsActive(source.Status) || !ticket.IsActive(target.Status) {
		return MergeTicketsPreview{}, ticket.ErrFinal
	}

	if source.CampusID != target.CampusID {
		return MergeTicketsPreview{}, CampusMismatch
	}
	normalizedCats := normalizeSynthesisCategories(activeCats)
	normalizedDepts := normalizeActiveDepartmentsList(activeDepts)

	out, err := s.merger.MergeTickets(ctx, MergePreviewInput{
		Source:           normalizeMergeTicketContext(source),
		Target:           normalizeMergeTicketContext(target),
		ActiveCategories: normalizedCats,
		ActiveDepts:      normalizedDepts,
	})
	if err != nil {
		slog.Warn("ticket merge AI preview failed", "source_ticket_id", source.ID, "target_ticket_id", target.ID, "error", apperror.Diagnostic(err))
		return MergeTicketsPreview{}, apperror.Unavailable
	}

	sanitizeMergePreview(&out, normalizedCats, normalizedDepts, target.Severity)
	return out, nil
}

// MergeTickets atomically transfers confirmed reports, affected users, and notification logs from source into target and deletes source.
func (s *Service) MergeTickets(ctx context.Context, actor identity.User, in MergeTicketsInput) (MergeTicketsResult, error) {
	if err := authorize(actor); err != nil {
		return MergeTicketsResult{}, err
	}
	if err := validateDistinctMergePair(in.SourceTicketID, in.TargetTicketID); err != nil {
		return MergeTicketsResult{}, err
	}
	title, err := domain.RequiredText(in.Title, 200)
	if err != nil {
		return MergeTicketsResult{}, err
	}
	summary, err := domain.RequiredText(in.Summary, 5000)
	if err != nil {
		return MergeTicketsResult{}, err
	}
	in.assessment, err = in.SeverityFactors.assessmentWithPolicy(s.SeverityPolicy(ctx))
	if err != nil || in.CategoryID == "" {
		return MergeTicketsResult{}, domain.ErrInvalid
	}
	depts, err := ticket.DistinctDepartments(in.DepartmentIDs)
	if err != nil {
		return MergeTicketsResult{}, err
	}
	if s.mergeStore == nil {
		return MergeTicketsResult{}, apperror.Unavailable
	}

	var result MergeTicketsResult
	var deletedObjectKeys []string
	err = s.tx.WithTx(ctx, func(tx context.Context) error {
		return s.mergeLockedTickets(tx, actor, in, title, summary, depts, &result, &deletedObjectKeys)
	})
	if err != nil {
		return MergeTicketsResult{}, err
	}

	s.publishThreadChanges(in.SourceTicketID, result.TargetTicketID)
	if result.TargetStatus == ticket.Resolved {
		s.wakeThreadPurger()
	}
	if s.objectDeleter != nil && len(deletedObjectKeys) > 0 {
		s.objectDeleter.DeleteObjects(ctx, deletedObjectKeys)
	}
	if result.TargetStatus == ticket.Resolved {
		s.dispatchNotification(ctx, MajorEvent{Type: notifications.Resolved, TicketID: result.TargetTicketID})
	} else {
		s.dispatchTicketEmbed(ctx, result.TargetTicketID, "")
	}
	return result, nil
}

func normalizeMergeTicketContext(tc MergeTicketContext) MergeTicketContext {
	tc.ID = truncateRunes(tc.ID, 128)
	tc.Title = truncateRunes(tc.Title, maxReevalTitleRunes)
	tc.Summary = truncateRunes(tc.Summary, maxReevalSummaryRune)
	if tc.Title == "" {
		tc.Title = truncateRunes(tc.TicketNumber, maxReevalTitleRunes)
	}
	if tc.Summary == "" {
		tc.Summary = tc.Title
	}
	tc.CategoryName = truncateRunes(tc.CategoryName, maxReevalCategoryRunes)
	tc.LocationName = truncateOptionalRunes(tc.LocationName, maxReevalTitleRunes)
	tc.DepartmentIDs = normalizeMergeOrReevalDeptIDs(tc.DepartmentIDs)
	return tc
}

func sanitizeMergePreview(out *MergeTicketsPreview, normalizedCats []MergePreviewCategory, normalizedDepts []ReevaluationDepartment, fallback ticket.Severity) {
	if out.SuggestedCategoryID != nil {
		validCat := false
		for _, cat := range normalizedCats {
			if cat.ID == *out.SuggestedCategoryID {
				validCat = true
				break
			}
		}
		if !validCat {
			out.SuggestedCategoryID = nil
		}
	}
	if !out.SuggestedSeverity.Valid() {
		out.SuggestedSeverity = fallback
	}
	out.RecommendedDepartmentIDs = activeReevaluationDepartments(normalizedDepts, out.RecommendedDepartmentIDs)
	if out.Keywords == nil {
		out.Keywords = []string{}
	}
}

func (s *Service) lockMergePair(ctx context.Context, actorID, sourceID, targetID string) (ticket.Ticket, ticket.Ticket, error) {
	// Lock both tickets in canonical UUID order so concurrent merges or department edits cannot deadlock.
	firstID, secondID := sourceID, targetID
	if firstID > secondID {
		firstID, secondID = secondID, firstID
	}
	firstTicket, err := s.checkTicket(ctx, firstID, actorID)
	if err != nil {
		return ticket.Ticket{}, ticket.Ticket{}, err
	}
	secondTicket, err := s.checkTicket(ctx, secondID, actorID)
	if err != nil {
		return ticket.Ticket{}, ticket.Ticket{}, err
	}
	source, target := firstTicket, secondTicket
	if source.ID != sourceID {
		source, target = secondTicket, firstTicket
	}

	if source.CampusID != target.CampusID {
		return source, target, CampusMismatch
	}
	return source, target, nil
}

func (s *Service) updateMergeTarget(
	ctx context.Context, actor identity.User, target *ticket.Ticket, in MergeTicketsInput,
	depts []string, title, summary string, now time.Time,
) error {
	if _, err := s.applyDepartmentReplacement(ctx, actor, target, depts, now); err != nil {
		return err
	}
	target.Title = title
	target.Summary = summary
	target.CategoryID = in.CategoryID
	target.SetSeverity(in.assessment)
	target.ReevaluationRevision++
	target.UpdatedAt = now
	if err := s.tickets.SaveState(ctx, *target); err != nil {
		return err
	}
	return nil
}

func (s *Service) recordMergeAudit(
	ctx context.Context, actor identity.User, source, target ticket.Ticket,
	movedReports, movedAffected int64, targetBefore map[string]any, depts []string,
) error {
	if err := s.record(ctx, actor, "TICKET", target.ID, "MERGE_TICKETS", map[string]any{
		"mergedFromTicketId":     source.ID,
		"mergedFromTicketNumber": source.TicketNumber,
		"sourceDeleted":          true,
		"movedReportCount":       movedReports,
		"movedAffectedCount":     movedAffected,
		"before":                 targetBefore,
		"after": map[string]any{
			"title": target.Title, "summary": target.Summary,
			"categoryId": target.CategoryID, "severity": target.Severity, "severityAssessment": target.SeverityAssessment, "departmentIds": depts,
		},
	}); err != nil {
		return err
	}
	if err := s.record(ctx, actor, "TICKET", source.ID, "MERGE_TICKETS", map[string]any{
		"mergedIntoTicketId":     target.ID,
		"mergedIntoTicketNumber": target.TicketNumber,
		"sourceDeleted":          true,
		"movedReportCount":       movedReports,
		"movedAffectedCount":     movedAffected,
	}); err != nil {
		return err
	}

	return nil
}

func (s *Service) mergeLockedTickets(
	tx context.Context, actor identity.User, in MergeTicketsInput, title, summary string, depts []string,
	result *MergeTicketsResult, deletedObjectKeys *[]string,
) error {

	source, target, err := s.lockMergePair(tx, actor.ID, in.SourceTicketID, in.TargetTicketID)
	if err != nil {
		return err
	}

	activeCat, err := s.refs.IsActiveCategory(tx, in.CategoryID)
	if err != nil {
		return err
	}
	if !activeCat {
		return domain.ErrCategoryUnavailable
	}
	if err := s.validateDepartments(tx, depts); err != nil {
		return err
	}

	now := s.now().UTC()
	movedReports, err := s.mergeStore.TransferConfirmedReports(tx, source.ID, target.ID)
	if err != nil {
		return err
	}
	movedAffected, err := s.mergeStore.MergeAffectedUsers(tx, source.ID, target.ID)
	if err != nil {
		return err
	}
	if err := s.mergeStore.OutdateTicketReevaluations(tx, target.ID); err != nil {
		return err
	}

	targetBefore := map[string]any{
		"title": target.Title, "summary": target.Summary,
		"categoryId": target.CategoryID, "severity": target.Severity, "severityAssessment": target.SeverityAssessment,
	}
	if err := s.updateMergeTarget(tx, actor, &target, in, depts, title, summary, now); err != nil {
		return err
	}

	if err := s.tickets.AppendActivity(tx, ticket.PublicActivityEvent{
		TicketID:  target.ID,
		Type:      ticket.ReportAttached,
		ActorID:   &actor.ID,
		ActorRole: "REVIEWER",
		Summary:   fmt.Sprintf("รวมเรื่อง %s (%d รายงาน) เข้ากับเรื่องนี้", source.TicketNumber, movedReports),
		CreatedAt: now,
	}); err != nil {
		return err
	}

	*deletedObjectKeys, err = s.mergeStore.DeleteSourceTicket(tx, source.ID, target.ID)
	if err != nil {
		return err
	}

	if err := s.recordMergeAudit(tx, actor, source, target, movedReports, movedAffected, targetBefore, depts); err != nil {
		return err
	}

	*result = MergeTicketsResult{
		SourceTicketID:     source.ID,
		SourceTicketNumber: source.TicketNumber,
		TargetTicketID:     target.ID,
		TargetTicketNumber: target.TicketNumber,
		TargetStatus:       target.Status,
		MovedReportCount:   movedReports,
		MovedAffectedCount: movedAffected,
	}
	if target.Status == ticket.Resolved {
		return s.enqueueNotification(tx, MajorEvent{Type: notifications.Resolved, TicketID: target.ID})
	}
	return nil
}
