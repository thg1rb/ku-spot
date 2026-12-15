package http

import (
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
	_ "time/tzdata" // Supply Asia/Bangkok data when the runtime image has no zoneinfo.

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

var (
	ticketNumber = regexp.MustCompile(`^TKT-[0-9]{4}-[0-9]{5}$`)
	reportNumber = regexp.MustCompile(`^RPT-[0-9]{4}-[0-9]{5}$`)
	username     = regexp.MustCompile(`^[A-Za-z0-9_]{3,30}$`)
	final        = apperror.New(409, "TICKET_IS_FINAL", "The ticket is resolved.")
	transition   = apperror.New(409, "TRANSITION_FORBIDDEN", "This operation is unavailable in the current ticket status.")
	completed    = apperror.New(409, "ALREADY_COMPLETED", "The department has already completed work.")
	notCompleted = apperror.New(409, "NOT_COMPLETED", "The department has not completed work.")
	separation   = apperror.New(403, "SEPARATION_OF_DUTIES_VIOLATION", "You cannot operate on a ticket you reported.")
)

func Register(router fiber.Router, s *app.Service, h *auth.Handler) {
	read := s.Readers()
	bangkok, err := time.LoadLocation("Asia/Bangkok")
	if err != nil {
		panic(err)
	} // Zone data is embedded above.
	router.Get("/campus/tickets", h.OptionalAuth, auth.RequireAuth, func(c fiber.Ctx) error {
		filter, page, err := parseList(c, bangkok)
		if err != nil {
			return err
		}
		result, err := read.ListPublic(c.Context(), filter, page)
		return respond(c, 200, result, err)
	})
	router.Get("/campus/tickets/map", h.OptionalAuth, auth.RequireAuth, func(c fiber.Ctx) error {
		filter, page, err := parseList(c, bangkok)
		if err != nil {
			return err
		}
		var window *pagination.Query
		if c.Request().URI().QueryArgs().Has("page") || c.Request().URI().QueryArgs().Has("pageSize") {
			window = &page
		}
		result, err := read.ListMap(c.Context(), filter, window)
		return respond(c, 200, result, err)
	})
	registerPublicDetails(router, s, h)
	registerDepartmentReads(router, s, h)
	for _, route := range []struct {
		path string
		op   app.Operation
	}{
		{"/start", app.Start}, {"/resume", app.Resume}, {"/actions", app.RecordAction}, {"/departments/complete", app.Complete},
		{"/departments/undo-complete", app.UndoComplete},
	} {
		router.Post("/tickets/:ticketId"+route.path, h.CheckWriteOrigin, h.OptionalAuth, auth.RequireDepartmentStaff, operate(s, route.op))
	}
	router.Put("/tickets/:ticketId/affected", h.CheckWriteOrigin, h.OptionalAuth, auth.RequireAuth, auth.RejectAdminOperational, affected(s, true))
	router.Delete("/tickets/:ticketId/affected", h.CheckWriteOrigin, h.OptionalAuth, auth.RequireAuth, auth.RejectAdminOperational, affected(s, false))
}

func registerPublicDetails(router fiber.Router, s *app.Service, h *auth.Handler) {
	read := s.Readers()
	router.Get("/campus/tickets/:ticketNumber", h.OptionalAuth, auth.RequireAuth, func(c fiber.Ctx) error {
		number := c.Params("ticketNumber")
		if !ticketNumber.MatchString(number) {
			return apperror.NotFound
		}
		var viewer *identity.User
		if actor, ok := auth.Actor(c); ok {
			viewer = &actor
		}
		result, err := s.PublicDetail(c.Context(), viewer, number)
		return respond(c, 200, result, err)
	})
	router.Get("/campus/reports/:reportNumber", h.OptionalAuth, auth.RequireAuth, func(c fiber.Ctx) error {
		number := c.Params("reportNumber")
		if !reportNumber.MatchString(number) {
			return apperror.NotFound
		}
		result, err := read.PublicReport(c.Context(), number)
		return respond(c, 200, result, err)
	})
	router.Get("/campus/users/:username", h.OptionalAuth, auth.RequireAuth, func(c fiber.Ctx) error {
		name := c.Params("username")
		if !username.MatchString(name) {
			return apperror.NotFound
		}
		page, err := pagination.Parse(c.Query("page"), c.Query("pageSize"))
		if err != nil {
			return err
		}
		campusID := c.Query("campusId")
		if campusID != "" {
			campusID, err = parseID(campusID)
			if err != nil {
				return err
			}
		}
		result, err := read.PublicProfile(c.Context(), name, campusID, page)
		return respond(c, 200, result, err)
	})
}

func registerDepartmentReads(router fiber.Router, s *app.Service, h *auth.Handler) {
	router.Get("/department/tickets", h.OptionalAuth, auth.RequireDepartmentStaff, func(c fiber.Ctx) error {
		filter, page, err := parseList(c, nil)
		if err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		result, err := s.ListDepartment(c.Context(), actor, filter, page)
		return respond(c, 200, result, err)
	})
	router.Get("/department/tickets/:ticketNumber", h.OptionalAuth, auth.RequireDepartmentStaff, func(c fiber.Ctx) error {
		number := c.Params("ticketNumber")
		if !ticketNumber.MatchString(number) {
			return apperror.NotFound
		}
		actor, _ := auth.Actor(c)
		result, err := s.DepartmentDetail(c.Context(), actor, number)
		return respond(c, 200, result, err)
	})
}

func parseList(c fiber.Ctx, zone *time.Location) (app.Filter, pagination.Query, error) {
	page, err := pagination.Parse(c.Query("page"), c.Query("pageSize"))
	if err != nil {
		return app.Filter{}, page, err
	}
	filter := app.Filter{Search: strings.TrimSpace(c.Query("q")), Severity: domain.Severity(c.Query("severity"))}
	if strings.ContainsRune(filter.Search, 0) || filter.Severity != "" && !filter.Severity.Valid() {
		return filter, page, apperror.Invalid
	}
	filter.Statuses, err = parseListStatuses(c.Query("status"), c.Query("group"), zone == nil)
	if err != nil {
		return filter, page, err
	}
	if err := parseListIDs(c, &filter, zone != nil); err != nil {
		return filter, page, err
	}
	if zone == nil {
		err := parseListCompletion(c, &filter)
		return filter, page, err
	}
	err = parseListDates(c, zone, &filter)
	return filter, page, err
}

func parseListStatuses(status, group string, department bool) ([]domain.TicketStatus, error) {
	var statuses []domain.TicketStatus
	if department && group != "" && (status != "" || group != "active" && group != "resolved") {
		return nil, apperror.Invalid
	}
	switch {
	case status != "":
		for _, raw := range strings.Split(status, ",") {
			v := domain.TicketStatus(strings.TrimSpace(raw))
			if !v.Valid() {
				return nil, apperror.Invalid
			}
			statuses = append(statuses, v)
		}
	case department && group == "resolved":
		statuses = []domain.TicketStatus{domain.Resolved}
	default:
		statuses = []domain.TicketStatus{domain.Confirmed, domain.InProgress, domain.WaitingInformation}
	}
	return statuses, nil
}

func parseListIDs(c fiber.Ctx, filter *app.Filter, public bool) error {
	ids := map[string]*string{"categoryId": &filter.CategoryID, "locationId": &filter.LocationID}
	if public {
		ids["departmentId"] = &filter.DepartmentID
		ids["campusId"] = &filter.CampusID
	}
	for key, value := range ids {
		if raw := c.Query(key); raw != "" {
			id, err := parseID(raw)
			if err != nil {
				return err
			}
			*value = id
		}
	}
	return nil
}

func parseListCompletion(c fiber.Ctx, filter *app.Filter) error {
	if completion := c.Query("myCompletion"); completion != "" {
		if (completion != "pending" && completion != "completed") ||
			slices.Contains(filter.Statuses, domain.Resolved) {
			return apperror.Invalid
		}
		completed := completion == "completed"
		filter.MyCompletion = &completed
	}
	return nil
}

func parseListDates(c fiber.Ctx, zone *time.Location, filter *app.Filter) error {
	if raw := c.Query("dateFrom"); raw != "" {
		from, err := time.ParseInLocation(time.DateOnly, raw, zone)
		if err != nil {
			return apperror.Invalid
		}
		filter.From = &from
	}
	if raw := c.Query("dateTo"); raw != "" {
		to, err := time.ParseInLocation(time.DateOnly, raw, zone)
		if err != nil || filter.From != nil && to.Before(*filter.From) {
			return apperror.Invalid
		}
		until := to.AddDate(0, 0, 1)
		filter.Until = &until
	}
	return nil
}

func parseID(raw string) (string, error) {
	id, err := uuid.Parse(raw)
	if err != nil || len(raw) != 36 || id == uuid.Nil {
		return "", apperror.Invalid
	}
	return id.String(), nil
}

type evidenceInput struct {
	EvidenceImageIDs []string `json:"evidenceImageIds"`
}

func operate(s *app.Service, op app.Operation) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := parseID(c.Params("ticketId"))
		if err != nil {
			return err
		}
		text, ids, err := decodeOperation(c, op)
		if err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		result, err := s.Operate(c.Context(), actor, id, op, text, ids)
		switch op {
		case app.RecordAction:
			return respond(c, 201, fiber.Map{"activity": result.Activity, "ticket": result.Ticket}, err)
		case app.Complete:
			return respond(c, 200, struct {
				app.DepartmentDetail
				AutoResolved bool `json:"autoResolved"`
			}{result.Ticket, result.AutoResolved}, err)
		default:
			return respond(c, 200, result.Ticket, err)
		}
	}
}

func decodeOperation(c fiber.Ctx, op app.Operation) (string, []string, error) {
	var text string
	var ids []string
	switch op {
	case app.RecordAction:
		var input *struct {
			evidenceInput
			Summary string `json:"summary"`
		}
		if err := platform.DecodeJSON(c, &input); err != nil {
			return "", nil, err
		}
		if input == nil {
			return "", nil, apperror.Invalid
		}
		text, ids = input.Summary, input.EvidenceImageIDs
	case app.Complete:
		var input *struct {
			evidenceInput
			Note string `json:"note"`
		}
		if err := platform.DecodeJSON(c, &input); err != nil {
			return "", nil, err
		}
		if input == nil {
			return "", nil, apperror.Invalid
		}
		text, ids = input.Note, input.EvidenceImageIDs
	case app.UndoComplete:
		var input *struct {
			Reason string `json:"reason"`
		}
		if err := platform.DecodeJSON(c, &input); err != nil {
			return "", nil, err
		}
		if input == nil {
			return "", nil, apperror.Invalid
		}
		text = input.Reason
	}
	return text, ids, nil
}

func affected(s *app.Service, mark bool) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := parseID(c.Params("ticketId"))
		if err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		result, err := s.Affected(c.Context(), actor, id, mark)
		return respond(c, 200, result, err)
	}
}

func respond(c fiber.Ctx, status int, value any, err error) error {
	switch {
	case err == nil:
		c.Set("Cache-Control", "no-store")
		return c.Status(status).JSON(value)
	case errors.Is(err, domain.ErrNotFound):
		return apperror.NotFound
	case errors.Is(err, domain.ErrUnassigned):
		return apperror.Forbidden
	case errors.Is(err, domain.ErrFinal):
		return final
	case errors.Is(err, domain.ErrTransition):
		return transition
	case errors.Is(err, domain.ErrAlreadyCompleted):
		return completed
	case errors.Is(err, domain.ErrNotCompleted):
		return notCompleted
	case errors.Is(err, domain.ErrSeparationOfDuties):
		return separation
	case errors.Is(err, media.ErrInvalidBinding):
		return app.ErrValidation
	case errors.Is(err, reports.ErrAdmin):
		return auth.AdminNonOperational
	default:
		return err
	}
}
