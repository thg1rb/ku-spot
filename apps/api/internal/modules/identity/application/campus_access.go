package application

import (
	"context"
	"slices"
	"strings"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const legacyBangkhenID = "b5500000-0000-4000-8000-000000000001"

func (s *Service) validateGlobalScopes(ctx context.Context, before domain.User, after *domain.User, patch UserPatch) error {
	campusAdmin := slices.Contains(after.Roles, domain.CampusAdministrator)
	if campusAdmin != (after.AdminCampusID != nil) {
		return apperror.New(422, "VALIDATION_ERROR", "Campus Administrators must be assigned exactly one campus.")
	}
	if !slices.Contains(after.Roles, domain.Reviewer) && patch.ReviewerCampusIDs == nil {
		after.ReviewerCampusIDs = nil
	}
	if slices.Contains(after.Roles, domain.Reviewer) && len(after.ReviewerCampusIDs) == 0 && patch.ReviewerCampusIDs == nil {
		after.ReviewerCampusIDs = []string{legacyBangkhenID}
	}
	if slices.Contains(after.Roles, domain.Reviewer) != (len(after.ReviewerCampusIDs) > 0) {
		return apperror.New(422, "VALIDATION_ERROR", "Reviewers must have at least one assigned campus.")
	}
	for _, id := range after.ReviewerCampusIDs {
		if !slices.Contains(before.ReviewerCampusIDs, id) && id != legacyBangkhenID {
			if err := s.requireCampus(ctx, id); err != nil {
				return err
			}
		}
	}
	if after.AdminCampusID != nil {
		return s.requireCampus(ctx, *after.AdminCampusID)
	}
	return nil
}

func (s *Service) requireCampus(ctx context.Context, id string) error {
	exists, err := s.repo.CampusExists(ctx, id)
	if err == nil && !exists {
		return apperror.New(422, "VALIDATION_ERROR", "The selected campus does not exist.")
	}
	return err
}

func (s *Service) applyCampusAdminPatch(ctx context.Context, actor, target domain.User, patch UserPatch) (domain.User, error) {
	if patch.Roles != nil || patch.IsActive != nil || patch.AdminCampusID != nil || patch.ReviewerCampusIDs != nil ||
		target.IsAnyAdmin() || !target.IsActive || !strings.HasSuffix(strings.ToLower(target.Email), "@ku.th") {
		return target, apperror.Forbidden
	}
	campusID := *actor.AdminCampusID
	updated := target
	if patch.Reviewer != nil {
		updated.ReviewerCampusIDs = slices.DeleteFunc(slices.Clone(target.ReviewerCampusIDs), func(id string) bool { return id == campusID })
		if *patch.Reviewer {
			updated.ReviewerCampusIDs = append(updated.ReviewerCampusIDs, campusID)
		}
		updated.Roles = setRole(updated.Roles, domain.Reviewer, len(updated.ReviewerCampusIDs) > 0)
	}
	if patch.DepartmentID != nil {
		if err := s.setScopedDepartment(ctx, campusID, &updated, *patch.DepartmentID); err != nil {
			return target, err
		}
	}
	if len(updated.Roles) == 0 {
		updated.Roles = []domain.Role{domain.Reporter}
	}
	return updated, nil
}

func (s *Service) setScopedDepartment(ctx context.Context, campusID string, user *domain.User, id *string) error {
	if user.DepartmentCampusID != nil && *user.DepartmentCampusID != campusID {
		return apperror.New(409, "SINGLE_DEPARTMENT_LIMIT", "The user already belongs to a department in another campus.")
	}
	if id != nil {
		campus, err := s.repo.DepartmentCampus(ctx, *id)
		if err != nil {
			return err
		}
		if campus != campusID {
			return apperror.Forbidden
		}
	}
	user.DepartmentID = id
	user.Roles = setRole(user.Roles, domain.Staff, id != nil)
	return nil
}

func setRole(roles []domain.Role, role domain.Role, enabled bool) []domain.Role {
	next := slices.DeleteFunc(slices.Clone(roles), func(value domain.Role) bool { return value == role })
	if enabled {
		next = append(next, role)
	}
	slices.Sort(next)
	return next
}
