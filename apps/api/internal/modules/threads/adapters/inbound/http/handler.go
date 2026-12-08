package http

import (
	"errors"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func Register(r fiber.Router, s application.Service, h *auth.Handler) {
	path := "/tickets/:ticketId/thread"
	r.Get(path, h.OptionalThreadAuth, auth.RequireAuth, readThread(s))
	r.Post(path+"/request-info", h.CheckWriteOrigin, h.OptionalThreadAuth, auth.RequireAuth, requestInformation(s))
	r.Post(path+"/messages", h.CheckWriteOrigin, h.OptionalThreadAuth, auth.RequireAuth, postMessage(s))
}

func readThread(s application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil {
			return apperror.Invalid
		}
		actor, _ := auth.Actor(c)
		result, err := s.Get(c.Context(), id.String(), actor)
		if err != nil {
			return mapError(err)
		}
		return c.JSON(result)
	}
}

func requestInformation(s application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil {
			return apperror.Invalid
		}
		if len(c.BodyRaw()) > 0 {
			var empty *struct{}
			if err := platform.DecodeJSON(c, &empty); err != nil {
				return err
			}
			if empty == nil {
				return apperror.Invalid
			}
		}
		actor, _ := auth.Actor(c)
		result, err := s.OpenThread(c.Context(), id.String(), actor)
		if err != nil {
			return mapError(err)
		}
		return c.Status(201).JSON(result)
	}
}

func postMessage(s application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil {
			return apperror.Invalid
		}
		var input struct {
			Body     string   `json:"body"`
			ImageIDs []string `json:"imageIds"`
		}
		if err := platform.DecodeJSON(c, &input); err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		result, err := s.PostMessage(c.Context(), id.String(), actor, input.Body, input.ImageIDs)
		if err != nil {
			return mapError(err)
		}
		return c.Status(201).JSON(result)
	}
}

func mapError(err error) error {
	switch {
	case errors.Is(err, ticket.ErrNotFound):
		return apperror.NotFound
	case errors.Is(err, domain.ErrDenied):
		return apperror.New(403, "THREAD_ACCESS_DENIED", "You do not have access to this thread.")
	case errors.Is(err, ticket.ErrSeparationOfDuties):
		return apperror.New(403, "SEPARATION_OF_DUTIES_VIOLATION", "You cannot request information on your own Ticket.")
	case errors.Is(err, ticket.ErrTransition):
		return apperror.New(409, "TRANSITION_FORBIDDEN", "The Ticket cannot enter this status.")
	case errors.Is(err, domain.ErrReadOnly):
		return apperror.New(409, "THREAD_READ_ONLY", "The thread is read-only.")
	case errors.Is(err, domain.ErrBody), errors.Is(err, media.ErrInvalidBinding):
		return apperror.New(422, "VALIDATION_ERROR", "Provide up to 5000 characters and up to five eligible images. A message needs text or an image.")
	case errors.Is(err, application.ErrImagesUnavailable):
		return apperror.Unavailable
	default:
		return err
	}
}
