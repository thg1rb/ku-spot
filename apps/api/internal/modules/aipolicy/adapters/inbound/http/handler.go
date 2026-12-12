package http

import (
	"bytes"
	"encoding/json"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identityDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type simulateBody struct {
	Weights            ticket.SeverityWeights    `json:"weights"`
	Thresholds         ticket.SeverityThresholds `json:"thresholds"`
	SafetyOverride     bool                      `json:"safetyOverride"`
	FromDate           *time.Time                `json:"fromDate,omitempty"`
	ToDate             *time.Time                `json:"toDate,omitempty"`
	UnderTriagePenalty float64                   `json:"underTriagePenalty,omitempty"`
}

type optimizeBody struct {
	FromDate           *time.Time `json:"fromDate,omitempty"`
	ToDate             *time.Time `json:"toDate,omitempty"`
	UnderTriagePenalty float64    `json:"underTriagePenalty,omitempty"`
}

type applyBody struct {
	Weights         ticket.SeverityWeights    `json:"weights"`
	Thresholds      ticket.SeverityThresholds `json:"thresholds"`
	SafetyOverride  bool                      `json:"safetyOverride"`
	Note            string                    `json:"note,omitempty"`
	MetricsSnapshot *domain.EvaluationMetrics `json:"metricsSnapshot,omitempty"`
}

func Register(api fiber.Router, service *application.Service, auth *identity.Handler) {
	group := api.Group("/admin/ai-policies", auth.OptionalAuth, identity.RequireExclusiveAdmin)
	group.Get("", getStateHandler(service))
	group.Post("/simulate", simulateHandler(service))
	group.Post("/optimize", optimizeHandler(service))
	group.Post("", applyHandler(service))
	group.Post("/:id/activate", activateHandler(service))
}

func getStateHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		state, err := service.GetState(c.Context(), toAdminActor(user))
		if err != nil {
			return err
		}
		return c.JSON(state)
	}
}

func simulateHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		var body simulateBody
		if err := decodeJSON(c.Body(), &body); err != nil {
			return apperror.Invalid
		}
		res, err := service.Simulate(c.Context(), toAdminActor(user), application.SimulateInput{
			Policy: ticket.SeverityPolicy{
				Weights:        body.Weights,
				Thresholds:     body.Thresholds,
				SafetyOverride: body.SafetyOverride,
			},
			FromDate:           body.FromDate,
			ToDate:             body.ToDate,
			UnderTriagePenalty: body.UnderTriagePenalty,
		})
		if err != nil {
			return err
		}
		return c.JSON(res)
	}
}

func optimizeHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		var body optimizeBody
		if len(bytes.TrimSpace(c.Body())) > 0 {
			if err := decodeJSON(c.Body(), &body); err != nil {
				return apperror.Invalid
			}
		}
		res, err := service.Optimize(c.Context(), toAdminActor(user), application.OptimizeInput{
			FromDate:           body.FromDate,
			ToDate:             body.ToDate,
			UnderTriagePenalty: body.UnderTriagePenalty,
		})
		if err != nil {
			return err
		}
		return c.JSON(res)
	}
}

func applyHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		var body applyBody
		if err := decodeJSON(c.Body(), &body); err != nil {
			return apperror.Invalid
		}
		saved, err := service.Apply(c.Context(), toAdminActor(user), application.ApplyInput{
			Policy: ticket.SeverityPolicy{
				Weights:        body.Weights,
				Thresholds:     body.Thresholds,
				SafetyOverride: body.SafetyOverride,
			},
			Note:            body.Note,
			MetricsSnapshot: body.MetricsSnapshot,
		})
		if err != nil {
			return err
		}
		return c.Status(fiber.StatusCreated).JSON(saved)
	}
}

func activateHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		id, err := uuid.Parse(c.Params("id"))
		if err != nil {
			return apperror.Invalid
		}
		activated, err := service.Activate(c.Context(), toAdminActor(user), id.String())
		if err != nil {
			return err
		}
		return c.JSON(activated)
	}
}

func toAdminActor(user identityDomain.User) application.AdminActor {
	roles := make([]string, 0, len(user.Roles))
	for _, r := range user.Roles {
		roles = append(roles, string(r))
	}
	return application.AdminActor{
		ID:             user.ID,
		Roles:          roles,
		ExclusiveAdmin: user.IsExclusiveAdmin(),
	}
}

func decodeJSON(raw []byte, dst any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if dec.More() {
		return apperror.Invalid
	}
	return nil
}
