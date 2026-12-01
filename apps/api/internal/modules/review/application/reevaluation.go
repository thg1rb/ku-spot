package application

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const (
	maxReevalReports     = 50
	maxReevalDepartments = 50
	maxReevalTitleRunes  = 200
	maxReevalSummaryRune = 4000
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
	CreatePendingReevaluation(ctx context.Context, run TicketAIReevaluation) error
	LoadReevaluationInput(ctx context.Context, ticketID string, revision int) (ReevaluationInput, bool, error)
	CompleteReevaluation(ctx context.Context, reevalID string, out ReevaluationOutput) error
	FailReevaluation(ctx context.Context, reevalID, errMsg string) error
	FailStaleReevaluations(ctx context.Context, cutoff time.Time, errMsg string) (int64, error)
	LockReevaluation(ctx context.Context, ticketID, reevalID string) (TicketAIReevaluation, error)
	MarkReevaluationReviewed(ctx context.Context, reevalID, actorID string, reviewedAt time.Time) error
	LatestConfirmedReportID(ctx context.Context, ticketID string) (string, error)
}

type ApplyReevaluationInput struct {
	Action        string           `json:"action"`
	Title         *string          `json:"title,omitempty"`
	Summary       *string          `json:"summary,omitempty"`
	Severity      *ticket.Severity `json:"severity,omitempty"`
	DepartmentIDs []string         `json:"departmentIds,omitempty"`
}

func (s *Service) SetReevaluation(store ReevaluationStore, summarizer TicketSummarizer) {
	s.reevalStore = store
	s.summarizer = summarizer
}

func (s *Service) createPendingReevaluation(ctx context.Context, ticketID, reportID string, revision int, now time.Time) (TicketAIReevaluation, error) {
	run := TicketAIReevaluation{
		ID:                       uuid.NewString(),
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
	if s.reevalStore == nil {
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
		return err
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
	if s.reevalStore == nil {
		return DepartmentResult{}, apperror.Unavailable
	}

	var (
		result            DepartmentResult
		applied           bool
		triggeredReportID string
	)
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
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
			if err := s.reevalStore.MarkReevaluationReviewed(tx, reevalID, actor.ID, now); err != nil {
				return err
			}
			if err := s.record(tx, actor, "TICKET", t.ID, "DISMISS_REEVALUATION", map[string]any{
				"reevaluationId": reevalID, "ticketRevision": reeval.TicketRevision,
			}); err != nil {
				return err
			}
			result = DepartmentResult{TicketID: t.ID, Status: t.Status, ResolvedAt: t.ResolvedAt}
			return nil
		}
		if reeval.Status != report.AICompleted {
			return report.ErrTransition
		}

		nextTitle, nextSummary, nextSeverity, nextDepts, err := s.resolveApplyFields(tx, &t, reeval, in)
		if err != nil {
			return err
		}
		before := map[string]any{
			"title": t.Title, "summary": t.Summary, "severity": t.Severity,
		}
		if _, err := s.applyDepartmentReplacement(tx, actor, &t, nextDepts, now); err != nil {
			return err
		}
		t.Title = nextTitle
		t.Summary = nextSummary
		t.Severity = nextSeverity
		t.UpdatedAt = now
		if err := s.tickets.SaveState(tx, t); err != nil {
			return err
		}
		if err := s.reevalStore.MarkReevaluationReviewed(tx, reevalID, actor.ID, now); err != nil {
			return err
		}
		if err := s.record(tx, actor, "TICKET", t.ID, "APPLY_REEVALUATION", map[string]any{
			"reevaluationId": reevalID,
			"ticketRevision": reeval.TicketRevision,
			"before":         before,
			"after": map[string]any{
				"title": t.Title, "summary": t.Summary, "severity": t.Severity, "departmentIds": nextDepts,
			},
		}); err != nil {
			return err
		}
		applied = true
		triggeredReportID = reeval.TriggeredByReportID
		result = DepartmentResult{TicketID: t.ID, Status: t.Status, ResolvedAt: t.ResolvedAt}
		if t.Status == ticket.Resolved {
			return s.enqueueNotification(tx, MajorEvent{Type: notifications.Resolved, TicketID: t.ID})
		}
		return nil
	})
	if err != nil {
		return DepartmentResult{}, err
	}
	if applied && result.Status == ticket.Resolved {
		s.dispatchNotification(ctx, MajorEvent{Type: notifications.Resolved, TicketID: ticketID})
	} else if applied {
		s.dispatchTicketEmbed(ctx, ticketID, triggeredReportID)
	}
	return result, nil
}

func (s *Service) resolveApplyFields(ctx context.Context, t *ticket.Ticket, reeval TicketAIReevaluation, in ApplyReevaluationInput) (string, string, ticket.Severity, []string, error) {
	rawTitle := t.Title
	if in.Title != nil {
		rawTitle = *in.Title
	} else if reeval.SuggestedTitle != nil {
		rawTitle = *reeval.SuggestedTitle
	}
	nextTitle, err := domain.RequiredText(rawTitle, 200)
	if err != nil {
		return "", "", "", nil, err
	}

	rawSummary := t.Summary
	if in.Summary != nil {
		rawSummary = *in.Summary
	} else if reeval.SuggestedSummary != nil {
		rawSummary = *reeval.SuggestedSummary
	}
	nextSummary, err := domain.RequiredText(rawSummary, 5000)
	if err != nil {
		return "", "", "", nil, err
	}

	nextSeverity := t.Severity
	if in.Severity != nil {
		nextSeverity = *in.Severity
	} else if reeval.SuggestedSeverity != nil {
		nextSeverity = *reeval.SuggestedSeverity
	}
	if !nextSeverity.Valid() {
		return "", "", "", nil, domain.ErrInvalid
	}

	nextDepts := in.DepartmentIDs
	if in.DepartmentIDs == nil {
		if len(reeval.RecommendedDepartmentIDs) > 0 {
			nextDepts = reeval.RecommendedDepartmentIDs
		} else {
			current, err := s.tickets.Assignments(ctx, t.ID)
			if err != nil {
				return "", "", "", nil, err
			}
			for _, a := range current {
				nextDepts = append(nextDepts, a.DepartmentID)
			}
		}
	}
	distinctDepts, err := ticket.DistinctDepartments(nextDepts)
	if err != nil {
		return "", "", "", nil, err
	}
	return nextTitle, nextSummary, nextSeverity, distinctDepts, nil
}

// FailStaleReevaluations sweeps pending re-evaluations older than cutoff to FAILED.
func (s *Service) FailStaleReevaluations(ctx context.Context) (int64, error) {
	if s.reevalStore == nil {
		return 0, nil
	}
	cutoff := s.now().UTC().Add(-2 * time.Minute)
	return s.reevalStore.FailStaleReevaluations(ctx, cutoff, "AI ticket re-evaluation timed out before completion.")
}

func (s *Service) runReevaluation(ctx context.Context, reevalID, ticketID string, revision int) {
	if s.reevalStore == nil || s.summarizer == nil || reevalID == "" {
		return
	}
	input, eligible, err := s.reevalStore.LoadReevaluationInput(ctx, ticketID, revision)
	if err != nil {
		slog.Warn("load ticket re-evaluation input failed", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
		_ = s.reevalStore.FailReevaluation(ctx, reevalID, "Unable to load ticket context for AI re-evaluation.")
		return
	}
	if !eligible || len(input.Reports) == 0 {
		_ = s.reevalStore.FailReevaluation(ctx, reevalID, "Ticket is no longer active or superseded by a newer revision.")
		return
	}
	if len(input.Reports) > maxReevalReports {
		input.Reports = input.Reports[:maxReevalReports]
	}
	if len(input.ActiveDepartments) > maxReevalDepartments {
		input.ActiveDepartments = input.ActiveDepartments[:maxReevalDepartments]
	}
	out, err := s.summarizer.SummarizeTicket(ctx, input)
	if err != nil {
		slog.Warn("ticket re-evaluation AI failed", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
		msg := strings.TrimSpace(err.Error())
		if msg == "" {
			msg = "AI gateway unavailable during ticket re-evaluation."
		}
		_ = s.reevalStore.FailReevaluation(ctx, reevalID, truncateRunes(msg, 400))
		return
	}
	out.SuggestedTitle = truncateRunes(strings.TrimSpace(out.SuggestedTitle), maxReevalTitleRunes)
	out.SuggestedSummary = truncateRunes(strings.TrimSpace(out.SuggestedSummary), maxReevalSummaryRune)
	if out.SuggestedTitle == "" || out.SuggestedSummary == "" || !out.SuggestedSeverity.Valid() {
		_ = s.reevalStore.FailReevaluation(ctx, reevalID, "AI returned incomplete ticket re-evaluation fields.")
		return
	}
	activeDeptSet := make(map[string]struct{}, len(input.ActiveDepartments))
	for _, dept := range input.ActiveDepartments {
		activeDeptSet[dept.ID] = struct{}{}
	}
	validDepts := make([]string, 0, len(out.RecommendedDepartmentIDs))
	for _, id := range out.RecommendedDepartmentIDs {
		if _, ok := activeDeptSet[id]; ok && !slices.Contains(validDepts, id) {
			validDepts = append(validDepts, id)
		}
	}
	out.RecommendedDepartmentIDs = validDepts
	if err := s.reevalStore.CompleteReevaluation(ctx, reevalID, out); err != nil {
		slog.Warn("complete ticket re-evaluation failed", "ticket_id", ticketID, "reeval_id", reevalID, "error", apperror.Diagnostic(err))
	}
}

func truncateRunes(value string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(value) <= maxRunes {
		return value
	}
	return string([]rune(value)[:maxRunes])
}
