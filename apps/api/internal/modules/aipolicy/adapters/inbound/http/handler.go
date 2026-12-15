package http

import (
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
	Weights                   ticket.SeverityWeights      `json:"weights"`
	Thresholds                ticket.SeverityThresholds   `json:"thresholds"`
	SafetyOverride            *bool                       `json:"safetyOverride"`
	FactorGuide               *ticket.SeverityFactorGuide `json:"factorGuide,omitempty"`
	DepartmentMinConfidence   *float64                    `json:"departmentMinConfidence,omitempty"`
	MaxRecommendedDepartments *int                        `json:"maxRecommendedDepartments,omitempty"`
	FromDate                  *time.Time                  `json:"fromDate,omitempty"`
	ToDate                    *time.Time                  `json:"toDate,omitempty"`
	UnderTriagePenalty        *float64                    `json:"underTriagePenalty,omitempty"`
}

type applyBody struct {
	Weights                   ticket.SeverityWeights      `json:"weights"`
	Thresholds                ticket.SeverityThresholds   `json:"thresholds"`
	SafetyOverride            *bool                       `json:"safetyOverride"`
	FactorGuide               *ticket.SeverityFactorGuide `json:"factorGuide,omitempty"`
	DepartmentMinConfidence   *float64                    `json:"departmentMinConfidence,omitempty"`
	MaxRecommendedDepartments *int                        `json:"maxRecommendedDepartments,omitempty"`
	Note                      string                      `json:"note,omitempty"`
	MetricsSnapshot           *domain.EvaluationMetrics   `json:"metricsSnapshot,omitempty"`
}

func resolveDeptRecPolicy(minConf *float64, maxDepts *int) (float64, int) {
	defaults := ticket.DefaultSeverityPolicy()
	conf := defaults.DepartmentMinConfidence
	if minConf != nil {
		conf = *minConf
	}
	maxD := defaults.MaxRecommendedDepartments
	if maxDepts != nil {
		maxD = *maxDepts
	}
	return conf, maxD
}

type updateModelBody struct {
	TriageModel string `json:"triageModel"`
}

func Register(api fiber.Router, service *application.Service, auth *identity.Handler) {
	reads := api.Group("/admin/ai-policies", auth.OptionalAuth, identity.RequireExclusiveAdmin)
	reads.Get("", getStateHandler(service))

	writes := api.Group("/admin/ai-policies", auth.CheckWriteOrigin, auth.OptionalAuth, identity.RequireExclusiveAdmin)
	writes.Post("/simulate", simulateHandler(service))
	writes.Post("", applyHandler(service))
	writes.Post("/:id/activate", activateHandler(service))

	modelReads := api.Group("/admin/ai-settings", auth.OptionalAuth, identity.RequireExclusiveAdmin)
	modelReads.Get("/model", getModelSettingsHandler(service))

	modelWrites := api.Group("/admin/ai-settings", auth.CheckWriteOrigin, auth.OptionalAuth, identity.RequireExclusiveAdmin)
	modelWrites.Patch("/model", updateModelSettingsHandler(service))
}

func getModelSettingsHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		settings, err := service.GetModelSettings(c.Context(), toAdminActor(user))
		if err != nil {
			return err
		}
		return c.JSON(settings)
	}
}

func updateModelSettingsHandler(service *application.Service) fiber.Handler {
	return func(c fiber.Ctx) error {
		user, _ := identity.Actor(c)
		var body updateModelBody
		if err := platform.DecodeJSON(c, &body); err != nil {
			return err
		}
		updated, err := service.UpdateModelSettings(c.Context(), toAdminActor(user), body.TriageModel)
		if err != nil {
			return err
		}
		return c.JSON(updated)
	}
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
		deptMinConf, maxRecDepts := resolveDeptRecPolicy(body.DepartmentMinConfidence, body.MaxRecommendedDepartments)
		res, err := service.Simulate(c.Context(), toAdminActor(user), application.SimulateInput{
			Policy: ticket.SeverityPolicy{
				Weights:                   body.Weights,
				Thresholds:                body.Thresholds,
				SafetyOverride:            *body.SafetyOverride,
				FactorGuide:               body.FactorGuide,
				DepartmentMinConfidence:   deptMinConf,
				MaxRecommendedDepartments: maxRecDepts,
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
		deptMinConf, maxRecDepts := resolveDeptRecPolicy(body.DepartmentMinConfidence, body.MaxRecommendedDepartments)
		saved, err := service.Apply(c.Context(), toAdminActor(user), application.ApplyInput{
			Policy: ticket.SeverityPolicy{
				Weights:                   body.Weights,
				Thresholds:                body.Thresholds,
				SafetyOverride:            *body.SafetyOverride,
				FactorGuide:               body.FactorGuide,
				DepartmentMinConfidence:   deptMinConf,
				MaxRecommendedDepartments: maxRecDepts,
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
