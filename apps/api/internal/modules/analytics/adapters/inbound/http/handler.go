package http

import (
	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/domain"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

func Register(r fiber.Router, s application.Service, h *auth.Handler) {
	r.Get("/department/analytics", h.OptionalAuth, auth.RequireDepartmentStaff, func(c fiber.Ctx) error {
		actor, _ := auth.Actor(c)
		result, err := s.Department(c.Context(), *actor.DepartmentID, c.Query("period", "all"))
		if err != nil {
			return err
		}
		return c.JSON(result)
	})
	r.Get("/admin/analytics", h.OptionalAuth, auth.RequireAnyAdmin, func(c fiber.Ctx) error {
		actor, _ := auth.Actor(c)
		filter := domain.Filter{Period: c.Query("period", "all"), DepartmentQ: c.Query("departmentQ")}
		if raw := c.Query("campusId"); raw != "" {
			id, err := uuid.Parse(raw)
			if err != nil {
				return apperror.Invalid
			}
			filter.CampusID = id.String()
		}
		if campus := actor.ManagedCampus(); campus != nil {
			if filter.CampusID != "" && filter.CampusID != *campus {
				return apperror.Forbidden
			}
			filter.CampusID = *campus
		}
		result, err := s.Admin(c.Context(), filter)
		if err != nil {
			return err
		}
		return c.JSON(result)
	})
}
