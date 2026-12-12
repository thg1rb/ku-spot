package http

import (
	"bytes"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identityDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type simulateBody struct {
	Weights            ticket.SeverityWeights    `json:"weights"`
	Thresholds         ticket.SeverityThresholds `json:"thresholds"`
	SafetyOverride     *bool                     `json:"safetyOverride"`
	FromDate           *time.Time                `json:"fromDate,omitempty"`
	ToDate             *time.Time                `json:"toDate,omitempty"`
	UnderTriagePenalty *float64                  `json:"underTriagePenalty,omitempty"`
}

type optimizeBody struct {
	FromDate           *time.Time `json:"fromDate,omitempty"`
	ToDate             *time.Time `json:"toDate,omitempty"`
	UnderTriagePenalty *float64   `json:"underTriagePenalty,omitempty"`
}

type applyBody struct {
	Weights         ticket.SeverityWeights    `json:"weights"`
	Thresholds      ticket.SeverityThresholds `json:"thresholds"`
	SafetyOverride  *bool                     `json:"safetyOverride"`
	Note            string                    `json:"note,omitempty"`
	MetricsSnapshot *domain.EvaluationMetrics `json:"metricsSnapshot,omitempty"`
}

func Register(api fiber.Router, service *application.Service, auth *identity.Handler) {
	reads := api.Group("/admin/ai-policies", auth.OptionalAuth, identity.RequireExclusiveAdmin)
	reads.Get("", getStateHandler(service))

	writes := api.Group("/admin/ai-policies", auth.CheckWriteOrigin, auth.OptionalAuth, identity.RequireExclusiveAdmin)
	writes.Post("/simulate", simulateHandler(service))
	writes.Post("/optimize", optimizeHandler(service))
	writes.Post("", applyHandler(service))
	writes.Post("/:id/activate", activateHandler(service))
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
		if err := platform.DecodeJSON(c, &body); err != nil {
			return err
		}
		if body.SafetyOverride == nil {
			return apperror.Invalid
		}
		penalty, err := resolveOptionalPenalty(body.UnderTriagePenalty)
		if err != nil {
			return err
		}
		res, err := service.Simulate(c.Context(), toAdminActor(user), application.SimulateInput{
			Policy: ticket.SeverityPolicy{
				Weights:        body.Weights,
				Thresholds:     body.Thresholds,
				SafetyOverride: *body.SafetyOverride,
			},
			FromDate:           body.FromDate,
			ToDate:             body.ToDate,
			UnderTriagePenalty: penalty,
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
		if len(bytes.TrimSpace(c.BodyRaw())) > 0 || c.Get("Content-Type") != "" {
			if err := platform.DecodeJSON(c, &body); err != nil {
				return err
			}
		}
		penalty, err := resolveOptionalPenalty(body.UnderTriagePenalty)
		if err != nil {
			return err
		}
		res, err := service.Optimize(c.Context(), toAdminActor(user), application.OptimizeInput{
			FromDate:           body.FromDate,
			ToDate:             body.ToDate,
			UnderTriagePenalty: penalty,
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
		if err := platform.DecodeJSON(c, &body); err != nil {
			return err
		}
		if body.SafetyOverride == nil {
			return apperror.Invalid
		}
		saved, err := service.Apply(c.Context(), toAdminActor(user), application.ApplyInput{
			Policy: ticket.SeverityPolicy{
				Weights:        body.Weights,
				Thresholds:     body.Thresholds,
				SafetyOverride: *body.SafetyOverride,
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

func resolveOptionalPenalty(raw *float64) (float64, error) {
	if raw == nil {
		return 0, nil
	}
	if *raw == 0 {
		return 0, apperror.New(422, "INVALID_SEVERITY_POLICY", domain.ErrInvalidPenalty.Error())
	}
	return *raw, nil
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
