package application

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"unicode/utf8"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type MergeTicketContext struct {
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
	SuggestedTitle           string          `json:"suggestedTitle"`
	SuggestedSummary         string          `json:"suggestedSummary"`
	SuggestedCategoryID      *string         `json:"suggestedCategoryId"`
	SuggestedSeverity        ticket.Severity `json:"suggestedSeverity"`
	RecommendedDepartmentIDs []string        `json:"recommendedDepartmentIds"`
	Keywords                 []string        `json:"keywords"`
	Rationale                *string         `json:"rationale"`
	ModelVersion             *string         `json:"modelVersion"`
}

type PreviewMergeInput struct {
	SourceTicketID string `json:"sourceTicketId"`
	TargetTicketID string `json:"targetTicketId"`
}

type MergeTicketsInput struct {
	SourceTicketID string          `json:"sourceTicketId"`
	TargetTicketID string          `json:"targetTicketId"`
	Title          string          `json:"title"`
	Summary        string          `json:"summary"`
	CategoryID     string          `json:"categoryId"`
	Severity       ticket.Severity `json:"severity"`
	DepartmentIDs  []string        `json:"departmentIds"`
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
	if !ticket.IsActive(source.Status) || !ticket.IsActive(target.Status) {
		return MergeTicketsPreview{}, ticket.ErrFinal
	}
	if err := s.checkTicketSoD(ctx, source.ID, actor.ID); err != nil {
		return MergeTicketsPreview{}, err
	}
	if err := s.checkTicketSoD(ctx, target.ID, actor.ID); err != nil {
		return MergeTicketsPreview{}, err
	}

	normalizeContext := func(tc MergeTicketContext) MergeTicketContext {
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
	normalizedCats := normalizeSynthesisCategories(activeCats)
	normalizedDepts := normalizeActiveDepartmentsList(activeDepts)

	out, err := s.merger.MergeTickets(ctx, MergePreviewInput{
		Source:           normalizeContext(source),
		Target:           normalizeContext(target),
		ActiveCategories: normalizedCats,
		ActiveDepts:      normalizedDepts,
	})
	if err != nil {
		slog.Warn("ticket merge AI preview failed", "source_ticket_id", source.ID, "target_ticket_id", target.ID, "error", apperror.Diagnostic(err))
		return MergeTicketsPreview{}, apperror.Unavailable
	}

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
		out.SuggestedSeverity = target.Severity
	}
	activeDeptSet := make(map[string]struct{}, len(normalizedDepts))
	for _, dept := range normalizedDepts {
		activeDeptSet[dept.ID] = struct{}{}
	}
	filteredDepts := make([]string, 0, len(out.RecommendedDepartmentIDs))
	for _, id := range out.RecommendedDepartmentIDs {
		if _, ok := activeDeptSet[id]; ok && !slices.Contains(filteredDepts, id) {
			filteredDepts = append(filteredDepts, id)
		}
	}
	out.RecommendedDepartmentIDs = filteredDepts
	if out.Keywords == nil {
		out.Keywords = []string{}
	}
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
	if !in.Severity.Valid() || in.CategoryID == "" {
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
		// Lock both tickets in canonical UUID order so concurrent merges or department edits cannot deadlock.
		firstID, secondID := in.SourceTicketID, in.TargetTicketID
		if firstID > secondID {
			firstID, secondID = secondID, firstID
		}
		firstTicket, err := s.checkTicket(tx, firstID, actor.ID)
		if err != nil {
			return err
		}
		secondTicket, err := s.checkTicket(tx, secondID, actor.ID)
		if err != nil {
			return err
		}
		source, target := firstTicket, secondTicket
		if source.ID != in.SourceTicketID {
			source, target = secondTicket, firstTicket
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
			"categoryId": target.CategoryID, "severity": target.Severity,
		}
		if _, err := s.applyDepartmentReplacement(tx, actor, &target, depts, now); err != nil {
			return err
		}
		target.Title = title
		target.Summary = summary
		target.CategoryID = in.CategoryID
		target.Severity = in.Severity
		target.ReevaluationRevision++
		target.UpdatedAt = now
		if err := s.tickets.SaveState(tx, target); err != nil {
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

		deletedObjectKeys, err = s.mergeStore.DeleteSourceTicket(tx, source.ID, target.ID)
		if err != nil {
			return err
		}

		if err := s.record(tx, actor, "TICKET", target.ID, "MERGE_TICKETS", map[string]any{
			"mergedFromTicketId":     source.ID,
			"mergedFromTicketNumber": source.TicketNumber,
			"sourceDeleted":          true,
			"movedReportCount":       movedReports,
			"movedAffectedCount":     movedAffected,
			"before":                 targetBefore,
			"after": map[string]any{
				"title": target.Title, "summary": target.Summary,
				"categoryId": target.CategoryID, "severity": target.Severity, "departmentIds": depts,
			},
		}); err != nil {
			return err
		}
		if err := s.record(tx, actor, "TICKET", source.ID, "MERGE_TICKETS", map[string]any{
			"mergedIntoTicketId":     target.ID,
			"mergedIntoTicketNumber": target.TicketNumber,
			"sourceDeleted":          true,
			"movedReportCount":       movedReports,
			"movedAffectedCount":     movedAffected,
		}); err != nil {
			return err
		}

		result = MergeTicketsResult{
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
	})
	if err != nil {
		return MergeTicketsResult{}, err
	}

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
