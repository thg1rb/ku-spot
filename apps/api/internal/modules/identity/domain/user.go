package domain

import (
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
)

type Role string

const (
	Reporter            Role = "REPORTER"
	Reviewer            Role = "REVIEWER"
	Staff               Role = "DEPARTMENT_STAFF"
	Administrator       Role = "ADMINISTRATOR"
	CampusAdministrator Role = "CAMPUS_ADMINISTRATOR"
)

var (
	ErrUsername              = errors.New("use 3–30 letters, digits or underscores")
	ErrRoles                 = errors.New("provide at least one valid, distinct role")
	ErrExclusiveAdmin        = errors.New("administrator must be the only role and have no department")
	ErrDepartmentRequired    = errors.New("department staff must have a department")
	ErrSingleDepartment      = errors.New("only department staff can belong to a department")
	ErrReviewerScope         = errors.New("reviewers must have exactly one assigned campus")
	ErrAdminScope            = errors.New("only campus administrators must have an admin campus")
	ErrOperationalCampus     = errors.New("reviewer and department campuses must match")
	ErrOperationalConflict   = errors.New("the user already operates in another campus")
	ErrSelfAdminChange       = errors.New("you cannot demote or suspend your own account")
	ErrLastAdmin             = errors.New("at least one active administrator must remain")
	ErrUsernameTaken         = errors.New("username is already taken")
	ErrInactive              = errors.New("account is inactive")
	ErrDepartmentUnavailable = errors.New("department does not exist or is inactive")
)

type User struct {
	CampusID           *string
	AdminCampusID      *string
	DepartmentCampusID *string
	ReviewerCampusID   *string
	DepartmentName     *string

	ID            string
	Username      string
	RealName      string
	Email         string
	EmailVerified bool
	HostedDomain  *string
	AvatarURL     *string
	AuthProvider  string
	Roles         []Role
	DepartmentID  *string
	IsActive      bool
	CreatedAt     time.Time
}

type ExternalIdentity struct {
	Provider      string
	SubjectID     string
	Email         string
	EmailVerified bool
	HostedDomain  string
	RealName      string
	AvatarURL     string
}

func ValidRole(role Role) bool {
	switch role {
	case Reporter, Reviewer, Staff, Administrator, CampusAdministrator:
		return true
	}
	return false
}

func (u User) CanReviewCampus(campusID string) bool {
	return u.IsActive && slices.Contains(u.Roles, Reviewer) && u.ReviewerCampusID != nil && *u.ReviewerCampusID == campusID
}

func (u User) OperationalCampusID() *string {
	if u.ReviewerCampusID != nil {
		return u.ReviewerCampusID
	}
	return u.DepartmentCampusID
}

func (u User) IsAnyAdmin() bool {
	return slices.Contains(u.Roles, Administrator) || slices.Contains(u.Roles, CampusAdministrator)
}

func (u User) IsCampusAdmin() bool {
	return u.IsActive && len(u.Roles) == 1 && u.Roles[0] == CampusAdministrator && u.AdminCampusID != nil && u.DepartmentID == nil && u.ReviewerCampusID == nil
}

func (u User) ManagedCampus() *string {
	if u.IsCampusAdmin() {
		return u.AdminCampusID
	}
	return nil
}

func (u User) IsExclusiveAdmin() bool {
	return u.IsActive && len(u.Roles) == 1 && u.Roles[0] == Administrator && u.AdminCampusID == nil && u.DepartmentID == nil && u.ReviewerCampusID == nil
}

func (u User) ValidateAccess() error {
	roles, departmentID := u.Roles, u.DepartmentID
	if (slices.Contains(roles, Administrator) || slices.Contains(roles, CampusAdministrator)) && (len(roles) != 1 || departmentID != nil || u.ReviewerCampusID != nil) {
		return ErrExclusiveAdmin
	}
	if len(roles) == 0 {
		return ErrRoles
	}
	seen := make(map[Role]bool, len(roles))
	for _, role := range roles {
		if !ValidRole(role) || seen[role] {
			return ErrRoles
		}
		seen[role] = true
	}
	switch {
	case seen[Staff] && departmentID == nil:
		return ErrDepartmentRequired
	case !seen[Staff] && departmentID != nil:
		return ErrSingleDepartment
	case seen[CampusAdministrator] != (u.AdminCampusID != nil):
		return ErrAdminScope
	case seen[Reviewer] != (u.ReviewerCampusID != nil):
		return ErrReviewerScope
	case u.ReviewerCampusID != nil && departmentID != nil &&
		(u.DepartmentCampusID == nil || *u.ReviewerCampusID != *u.DepartmentCampusID):
		return ErrOperationalCampus
	}
	return nil
}

func ProtectLastAdmin(before, after User, activeAdmins int64) error {
	if before.IsExclusiveAdmin() && !after.IsExclusiveAdmin() && activeAdmins <= 1 {
		return ErrLastAdmin
	}
	return nil
}

var usernamePattern = regexp.MustCompile(`^[A-Za-z0-9_]{3,30}$`)
var usernameUnsafe = regexp.MustCompile(`[^A-Za-z0-9_]+`)

func NormalizeUsername(input string) (string, error) {
	name := strings.TrimSpace(input)
	if !usernamePattern.MatchString(name) {
		return "", ErrUsername
	}
	return name, nil
}

func InitialUsername(email, suffix string) string {
	prefix, _, _ := strings.Cut(strings.ToLower(email), "@")
	base := strings.Trim(usernameUnsafe.ReplaceAllString(prefix, "_"), "_")
	if len(base) < 3 {
		base = "user_" + base
	}
	if suffix != "" {
		suffix = "_" + suffix
	}
	return base[:min(len(base), 30-len(suffix))] + suffix
}
