package application

import (
	"context"
	"slices"
	"strings"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

func (s *Service) applyGlobalAdminPatch(ctx context.Context, target domain.User, patch UserPatch) (domain.User, error) {
	if patch.Reporter != nil || patch.Reviewer != nil || patch.DepartmentID != nil {
		return target, apperror.Forbidden
	}
	updated := target
	if patch.Roles != nil {
		if err := setAdminRole(&updated, *patch.Roles); err != nil {
			return target, err
		}
	}
	if patch.IsActive != nil {
		updated.IsActive = *patch.IsActive
	}
	if err := s.setAdminCampus(ctx, target, &updated, patch.AdminCampusID); err != nil {
		return target, err
	}
	return updated, nil
}

func setAdminRole(user *domain.User, roles []domain.Role) error {
	if len(roles) != 1 {
		return apperror.Forbidden
	}
	switch roles[0] {
	case domain.Administrator, domain.CampusAdministrator:
	case domain.Reporter:
		if !user.IsAnyAdmin() {
			return apperror.Forbidden
		}
	default:
		return apperror.Forbidden
	}
	user.Roles = roles
	user.ReviewerCampusID = nil
	user.DepartmentID = nil
	user.DepartmentCampusID = nil
	user.DepartmentName = nil
	if roles[0] != domain.CampusAdministrator {
		user.AdminCampusID = nil
	}
	return nil
}

func (s *Service) setAdminCampus(ctx context.Context, before domain.User, updated *domain.User, campus **string) error {
	if campus == nil {
		return nil
	}
	if !slices.Contains(updated.Roles, domain.CampusAdministrator) {
		if !slices.Contains(before.Roles, domain.CampusAdministrator) || *campus != nil {
			return apperror.Forbidden
		}
		return nil
	}
	if *campus != nil {
		exists, err := s.repo.CampusExists(ctx, **campus)
		if err != nil {
			return err
		}
		if !exists {
			return domain.ErrAdminScope
		}
	}
	updated.AdminCampusID = *campus
	return nil
}

func (s *Service) applyCampusAdminPatch(ctx context.Context, actor, target domain.User, patch UserPatch) (domain.User, error) {
	if patch.Roles != nil || patch.IsActive != nil || patch.AdminCampusID != nil ||
		target.IsAnyAdmin() || !target.IsActive || !strings.HasSuffix(strings.ToLower(target.Email), s.emailDomainSuffix) {
		return target, apperror.Forbidden
	}
	campusID := *actor.AdminCampusID
	if operational := target.OperationalCampusID(); operational != nil && *operational != campusID {
		return target, domain.ErrOperationalConflict
	}
	updated := target
	if patch.Reporter != nil {
		updated.Roles = setRole(updated.Roles, domain.Reporter, *patch.Reporter)
	}
	if patch.Reviewer != nil {
		updated.ReviewerCampusID = nil
		if *patch.Reviewer {
			updated.ReviewerCampusID = &campusID
		}
		updated.Roles = setRole(updated.Roles, domain.Reviewer, *patch.Reviewer)
	}
	if patch.DepartmentID != nil {
		if err := s.setScopedDepartment(ctx, campusID, &updated, *patch.DepartmentID); err != nil {
			return target, err
		}
	}
	return updated, nil
}

func (s *Service) setScopedDepartment(ctx context.Context, campusID string, user *domain.User, id *string) error {
	if id == nil {
		user.DepartmentCampusID = nil
	} else {
		campus, err := s.repo.DepartmentCampus(ctx, *id)
		if err != nil {
			return err
		}
		if campus != campusID {
			return apperror.Forbidden
		}
		user.DepartmentCampusID = &campus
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
