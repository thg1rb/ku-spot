package http

import (
	"encoding/json"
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

// Decode individual verdict values separately so wrong enum values, including
// legacy JSON numbers, use the feedback validation response.
type feedbackBody struct {
	Ratings struct {
		Speed         json.RawMessage `json:"speed"`
		Quality       json.RawMessage `json:"quality"`
		Communication json.RawMessage `json:"communication"`
		Overall       json.RawMessage `json:"overall"`
	} `json:"ratings"`
	Reasons domain.Reasons `json:"reasons"`
	Comment *string        `json:"comment"`
}

func verdict(raw json.RawMessage) domain.Verdict {
	var value domain.Verdict
	if err := json.Unmarshal(raw, &value); err != nil {
		return ""
	}
	return value
}

func (body feedbackBody) input() domain.Input {
	return domain.Input{
		Ratings: domain.Ratings{
			Speed:         verdict(body.Ratings.Speed),
			Quality:       verdict(body.Ratings.Quality),
			Communication: verdict(body.Ratings.Communication),
			Overall:       verdict(body.Ratings.Overall),
		},
		Reasons: body.Reasons,
		Comment: body.Comment,
	}
}

func Register(r fiber.Router, s application.Service, h *auth.Handler) {
	r.Post("/tickets/:ticketId/feedback", h.CheckWriteOrigin, h.OptionalAuth, auth.RequireAuth, auth.RejectAdminOperational, func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil {
			return apperror.Invalid
		}
		var body feedbackBody
		if err := platform.DecodeJSON(c, &body); err != nil {
			return err
		}
		actor, _ := auth.Actor(c)
		result, err := s.Write(c.Context(), id.String(), actor, body.input())
		if errors.Is(err, ticket.ErrNotFound) {
			return apperror.NotFound
		}
		if err != nil {
			return err
		}
		c.Set("Cache-Control", "no-store")
		return c.Status(fiber.StatusCreated).JSON(result)
	})
}
