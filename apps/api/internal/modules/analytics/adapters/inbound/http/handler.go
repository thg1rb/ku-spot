package http

import (
	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/domain"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
)

func Register(r fiber.Router, s application.Service, h *auth.Handler) {
	r.Get("/department/analytics", h.OptionalAuth, auth.RequireDepartmentStaff, func(c fiber.Ctx) error {
		actor, _ := auth.Actor(c)
		result, err := s.Department(c.Context(), *actor.DepartmentID)
		if err != nil {
			return err
		}
		return c.JSON(result)
	})
	r.Get("/admin/analytics", h.OptionalAuth, auth.RequireExclusiveAdmin, func(c fiber.Ctx) error {
		result, err := s.Admin(c.Context(), domain.Filter{Period: c.Query("period", "all"), DepartmentQ: c.Query("departmentQ")})
		if err != nil {
			return err
		}
		return c.JSON(result)
	})
}
