package http

import (
	"errors"
	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func Register(r fiber.Router, s application.Service, h *auth.Handler) {
	r.Put("/tickets/:ticketId/feedback", h.CheckWriteOrigin, h.OptionalAuth, auth.RequireAuth, auth.RejectAdminOperational, func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil {
			return apperror.Invalid
		}
		var input domain.Input
		if err := platform.DecodeJSON(c, &input); err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		result, err := s.Write(c.Context(), id.String(), actor, input)
		if errors.Is(err, ticket.ErrNotFound) {
			return apperror.NotFound
		}
		if err != nil {
			return err
		}
		return c.JSON(result)
	})
}
