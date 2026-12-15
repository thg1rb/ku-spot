package http

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

var (
	reportNumber = regexp.MustCompile(`^RPT-[0-9]{4}-[0-9]{5}$`)
	ticketNumber = regexp.MustCompile(`^TKT-[0-9]{4}-[0-9]{5}$`)
)

func RequireReviewer(h *auth.Handler) []any {
	return []any{h.OptionalAuth, auth.RequireAuth, auth.RejectAdminOperational, auth.RequireRoles(identity.Reviewer)}
}

func Register(router fiber.Router, s *app.Service, h *auth.Handler) {
	read := func(path string, fn fiber.Handler) {
		handlers := append(RequireReviewer(h), fn)
		router.Get("/reviewer"+path, handlers[0], handlers[1:]...)
	}
	write := func(method, path string, fn fiber.Handler) {
		router.Add([]string{method}, "/reviewer"+path, h.CheckWriteOrigin, append(RequireReviewer(h), fn)...)
	}
	registerReviewLists(s, read)
	registerReviewDetails(s, read)
	read("/severity-policy", func(c fiber.Ctx) error { return c.JSON(s.SeverityPolicy(c.Context())) })
	registerReportDecisions(s, write)
	registerReportReassignment(s, write)
	registerSplit(s, write)
	registerMerge(s, write)
	registerTicketChanges(s, write)
	registerReevaluationTrigger(s, write)
	registerReevaluationDecision(s, write)
}

type rejectRequest struct {
	ExpectedVersion int    `json:"expectedVersion"`
	Reason          string `json:"reason"`
}

type departmentsRequest struct {
	DepartmentIDs []string `json:"departmentIds"`
}

func registerReviewLists(s *app.Service, read func(string, fiber.Handler)) {
	read("/queue", func(c fiber.Ctx) error {
		page, err := pagination.Parse(c.Query("page"), c.Query("pageSize"))
		if err != nil {
			return err
		}
		campusID := c.Query("campusId")
		if campusID != "" {
			parsed, err := uuid.Parse(campusID)
			if err != nil {
				return apperror.Invalid
			}
			campusID = parsed.String()
		}
		filter := app.QueueFilter{CampusID: campusID, Search: strings.TrimSpace(c.Query("q")), ReportNumber: c.Query("reportNumber"),
			AIStatus: c.Query("aiStatus")}
		if strings.ContainsRune(filter.Search, 0) || filter.ReportNumber != "" && !reportNumber.MatchString(filter.ReportNumber) {
			return apperror.Invalid
		}
		switch filter.AIStatus {
		case "", "NOT_RUN", "PENDING", "COMPLETED", "FAILED":
		default:
			return apperror.Invalid
		}
		actor, _ := auth.Actor(c)
		value, err := s.ListQueue(c.Context(), actor, filter, page)
		return respond(c, 200, value, err)
	})
	registerTicketList(s, read)
}

func registerReviewDetails(s *app.Service, read func(string, fiber.Handler)) {
	read("/tickets/:ticketId", func(c fiber.Ctx) error {
		number := c.Params("ticketId")
		if !ticketNumber.MatchString(number) {
			return apperror.Invalid
		}
		actor, _ := auth.Actor(c)
		value, err := s.GetTicket(c.Context(), actor, number)
		return respond(c, 200, value, err)
	})
	read("/tickets/:ticketId/reports/:reportId/move-candidates", func(c fiber.Ctx) error {
		ticketID := c.Params("ticketId")
		reportID := c.Params("reportId")
		if err := normalizeID(&ticketID); err != nil {
			return err
		}
		if err := normalizeID(&reportID); err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		value, err := s.ListMoveCandidates(c.Context(), actor, ticketID, reportID)
		return respond(c, 200, value, err)
	})
}

func registerReportDecisions(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPost, "/reports/:id/confirm-new", mutation("id", 201,
		func(ctx context.Context, actor identity.User, id string, in app.ConfirmNewInput) (app.ConfirmResult, error) {
			if err := normalizeConfirmation(&in.Confirmation); err != nil {
				return app.ConfirmResult{}, err
			}
			return s.ConfirmNew(ctx, actor, id, in)
		}))
	write(fiber.MethodPost, "/reports/:id/confirm-existing", mutation("id", 200,
		func(ctx context.Context, actor identity.User, id string, in app.ConfirmExistingInput) (app.ConfirmResult, error) {
			if err := normalizeConfirmation(&in.Confirmation); err != nil {
				return app.ConfirmResult{}, err
			}
			if err := normalizeOptionalID(&in.TargetTicketID); err != nil {
				return app.ConfirmResult{}, err
			}
			return s.ConfirmExisting(ctx, actor, id, in)
		}))
	write(fiber.MethodPost, "/reports/:id/reject", mutation("id", 200,
		func(ctx context.Context, actor identity.User, id string, in rejectRequest) (app.ReportResult, error) {
			return s.Reject(ctx, actor, id, in.ExpectedVersion, in.Reason)
		}))
}

func registerReportReassignment(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPost, "/tickets/:ticketId/reports/:reportId/move", func(c fiber.Ctx) error {
		reportID := c.Params("reportId")
		if err := normalizeID(&reportID); err != nil {
			return err
		}
		return mutation("ticketId", 200, func(ctx context.Context, actor identity.User, sourceID string, in app.MoveReportInput) (app.MoveReportResult, error) {
			if err := normalizeID(&in.TargetTicketID); err != nil {
				return app.MoveReportResult{}, err
			}
			return s.MoveReport(ctx, actor, sourceID, reportID, in)
		})(c)
	})
	write(fiber.MethodPost, "/tickets/:ticketId/reports/:reportId/detach-reject", func(c fiber.Ctx) error {
		return mutation("ticketId", 200, func(ctx context.Context, actor identity.User, ticketID string, in app.DetachRejectInput) (app.DetachRejectResult, error) {
			reportID := c.Params("reportId")
			if err := normalizeID(&reportID); err != nil {
				return app.DetachRejectResult{}, err
			}
			return s.DetachAndReject(ctx, actor, ticketID, reportID, in)
		})(c)
	})
}

func registerSplit(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPost, "/tickets/:ticketId/split/preview", mutation("ticketId", 200,
		func(ctx context.Context, actor identity.User, id string, in app.SplitPreviewRequest) (app.SplitPreview, error) {
			if err := normalizeIDs(in.ReportIDs); err != nil {
				return app.SplitPreview{}, err
			}
			return s.PreviewSplit(ctx, actor, id, in)
		}))
	write(fiber.MethodPost, "/tickets/:ticketId/split", mutation("ticketId", 201,
		func(ctx context.Context, actor identity.User, id string, in app.SplitTicketInput) (app.SplitTicketResult, error) {
			if err := normalizeID(&in.PrimaryLocationReportID); err != nil {
				return app.SplitTicketResult{}, err
			}
			if err := normalizeID(&in.CategoryID); err != nil {
				return app.SplitTicketResult{}, err
			}
			if err := normalizeIDs(in.ReportIDs); err != nil {
				return app.SplitTicketResult{}, err
			}
			if err := normalizeIDs(in.DepartmentIDs); err != nil {
				return app.SplitTicketResult{}, err
			}
			return s.SplitTicket(ctx, actor, id, in)
		}))
}

func registerMerge(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPost, "/tickets/merge/preview", writeBody(200,
		func(ctx context.Context, actor identity.User, in app.PreviewMergeInput) (app.MergeTicketsPreview, error) {
			if err := normalizeID(&in.SourceTicketID); err != nil {
				return app.MergeTicketsPreview{}, err
			}
			if err := normalizeID(&in.TargetTicketID); err != nil {
				return app.MergeTicketsPreview{}, err
			}
			return s.PreviewMerge(ctx, actor, in)
		}))
	write(fiber.MethodPost, "/tickets/merge", writeBody(200,
		func(ctx context.Context, actor identity.User, in app.MergeTicketsInput) (app.MergeTicketsResult, error) {
			if err := normalizeID(&in.SourceTicketID); err != nil {
				return app.MergeTicketsResult{}, err
			}
			if err := normalizeID(&in.TargetTicketID); err != nil {
				return app.MergeTicketsResult{}, err
			}
			if err := normalizeID(&in.CategoryID); err != nil {
				return app.MergeTicketsResult{}, err
			}
			if err := normalizeIDs(in.DepartmentIDs); err != nil {
				return app.MergeTicketsResult{}, err
			}
			return s.MergeTickets(ctx, actor, in)
		}))
}

func registerTicketChanges(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPatch, "/tickets/:ticketId", mutation("ticketId", 200, s.UpdateTicketMetadata))
	write(fiber.MethodPut, "/tickets/:ticketId/departments", mutation("ticketId", 200,
		func(ctx context.Context, actor identity.User, id string, in departmentsRequest) (app.DepartmentResult, error) {
			if err := normalizeIDs(in.DepartmentIDs); err != nil {
				return app.DepartmentResult{}, err
			}
			return s.ReplaceDepartments(ctx, actor, id, in.DepartmentIDs)
		}))
}

func registerReevaluationTrigger(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPost, "/tickets/:ticketId/reevaluate", func(c fiber.Ctx) error {
		id := c.Params("ticketId")
		if err := normalizeID(&id); err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		value, err := s.TriggerReevaluation(c.Context(), actor, id)
		return respond(c, 202, value, err)
	})
}

func registerReevaluationDecision(s *app.Service, write func(string, string, fiber.Handler)) {
	write(fiber.MethodPost, "/tickets/:ticketId/reevaluations/:reevalId/apply", func(c fiber.Ctx) error {
		ticketID := c.Params("ticketId")
		reevalID := c.Params("reevalId")
		if err := normalizeID(&ticketID); err != nil {
			return err
		}
		if err := normalizeID(&reevalID); err != nil {
			return err
		}
		var input *app.ApplyReevaluationInput
		if err := platform.DecodeJSON(c, &input); err != nil {
			return err
		}
		if input == nil {
			return apperror.Invalid
		}
		if input.DepartmentIDs != nil {
			if err := normalizeIDs(input.DepartmentIDs); err != nil {
				return err
			}
		}
		actor, _ := auth.Actor(c)
		value, err := s.ApplyReevaluation(c.Context(), actor, ticketID, reevalID, *input)
		return respond(c, 200, value, err)
	})
}

func mutation[I, O any](param string, status int, fn func(context.Context, identity.User, string, I) (O, error)) fiber.Handler {
	return func(c fiber.Ctx) error {
		id := c.Params(param)
		if err := normalizeID(&id); err != nil {
			return err
		}
		var input *I
		if err := platform.DecodeJSON(c, &input); err != nil {
			return err
		}
		if input == nil {
			return apperror.Invalid
		}
		actor, _ := auth.Actor(c)
		value, err := fn(c.Context(), actor, id, *input)
		return respond(c, status, value, err)
	}
}

func writeBody[I, O any](status int, fn func(context.Context, identity.User, I) (O, error)) fiber.Handler {
	return func(c fiber.Ctx) error {
		var input *I
		if err := platform.DecodeJSON(c, &input); err != nil {
			return err
		}
		if input == nil {
			return apperror.Invalid
		}
		actor, _ := auth.Actor(c)
		value, err := fn(c.Context(), actor, *input)
		return respond(c, status, value, err)
	}
}

func normalizeID(raw *string) error {
	id, err := uuid.Parse(*raw)
	if err != nil || len(*raw) != 36 || id == uuid.Nil {
		return apperror.Invalid
	}
	*raw = id.String()
	return nil
}

func normalizeOptionalID(raw *string) error {
	if *raw == "" {
		return nil
	}
	return normalizeID(raw)
}

func normalizeIDs(ids []string) error {
	for i := range ids {
		if err := normalizeID(&ids[i]); err != nil {
			return err
		}
	}
	return nil
}

func parseQueryUUIDs(raw string, maxItems int) ([]string, error) {
	if raw == "" {
		return nil, nil
	}
	parts := strings.Split(raw, ",")
	if len(parts) > maxItems {
		return nil, apperror.Invalid
	}
	seen := make(map[string]struct{}, len(parts))
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		id := part
		if err := normalizeID(&id); err != nil {
			return nil, err
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

func normalizeConfirmation(in *app.Confirmation) error {
	if err := normalizeOptionalID(&in.CategoryID); err != nil {
		return err
	}
	return normalizeIDs(in.DepartmentIDs)
}

func respond(c fiber.Ctx, status int, data any, err error) error {
	if err != nil {
		return mapError(err)
	}
	return c.Status(status).JSON(data)
}

func mapError(err error) error {
	var stale domain.StaleVersion
	switch {
	case errors.As(err, &stale):
		e := apperror.New(409, "STALE_REPORT_VERSION", "Reload the report before making a decision.")
		e.Details = map[string]any{"expectedVersion": stale.Expected, "currentVersion": stale.Current}
		return e
	case errors.Is(err, report.ErrAdmin):
		return auth.AdminNonOperational
	case errors.Is(err, domain.ErrSoD):
		return apperror.New(403, "SEPARATION_OF_DUTIES_VIOLATION", "A reporter cannot act as reviewer on their own report or ticket.")
	case errors.Is(err, report.ErrNotFound), errors.Is(err, ticket.ErrNotFound):
		return apperror.NotFound
	case errors.Is(err, domain.ErrStaleReevaluation):
		return apperror.New(409, "STALE_REEVALUATION", "The ticket re-evaluation is outdated or already reviewed.")
	case errors.Is(err, domain.ErrLastReportUseMerge):
		return apperror.New(409, "LAST_REPORT_USE_MERGE", "Use ticket merge to move the last confirmed report.")
	case errors.Is(err, domain.ErrLastReportRemaining):
		return apperror.New(409, "LAST_REPORT_REMAINING_REQUIRED", "Leave at least one confirmed report on the source ticket.")
	case errors.Is(err, ticket.ErrFinal):
		return apperror.New(409, "TICKET_IS_FINAL", "The ticket is resolved.")
	case errors.Is(err, report.ErrTransition):
		return apperror.New(409, "TRANSITION_FORBIDDEN", "The report status does not allow this action.")
	case errors.Is(err, domain.ErrConfirmVoidRequired):
		return apperror.New(409, "CONFIRM_VOID_REQUIRED", "Confirm permanent deletion of this ticket.")
	case errors.Is(err, domain.ErrReasonRequired):
		return apperror.New(422, "REJECTION_REASON_REQUIRED", "Provide a rejection reason.")
	case errors.Is(err, ticket.ErrDepartmentRequired):
		return apperror.New(422, "DEPARTMENT_REQUIRED", "Select at least one department.")
	case errors.Is(err, domain.ErrDepartmentUnavailable):
		return apperror.New(422, "DEPARTMENT_UNAVAILABLE", "Select an active department.")
	case errors.Is(err, domain.ErrCategoryUnavailable):
		return apperror.New(422, "CATEGORY_UNAVAILABLE", "Select an active category.")
	case errors.Is(err, domain.ErrInvalid), errors.Is(err, report.ErrInvalid):
		return apperror.New(422, "VALIDATION_ERROR", "Check the reviewer decision fields.")
	default:
		return err
	}
}

func registerTicketList(s *app.Service, read func(string, fiber.Handler)) {
	read("/tickets", func(c fiber.Ctx) error {
		page, err := pagination.Parse(c.Query("page"), c.Query("pageSize"))
		if err != nil {
			return err
		}
		ids, err := parseQueryUUIDs(c.Query("ids"), 10)
		if err != nil {
			return err
		}
		campusID := c.Query("campusId")
		if campusID != "" {
			parsed, err := uuid.Parse(campusID)
			if err != nil {
				return apperror.Invalid
			}
			campusID = parsed.String()
		}
		filter := app.TicketFilter{CampusID: campusID, IDs: ids, Search: strings.TrimSpace(c.Query("q")), Status: ticket.TicketStatus(c.Query("status")),
			Severity: ticket.Severity(c.Query("severity"))}
		if strings.ContainsRune(filter.Search, 0) || filter.Status != "" && !filter.Status.Valid() || filter.Severity != "" && !filter.Severity.Valid() {
			return apperror.Invalid
		}
		actor, _ := auth.Actor(c)
		value, err := s.ListTickets(c.Context(), actor, filter, page)
		return respond(c, 200, value, err)
	})
}
