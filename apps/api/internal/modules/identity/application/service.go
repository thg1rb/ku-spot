package application

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

const SessionLifetime = 7 * 24 * time.Hour

var ErrProviderIdentity = errors.New("provider identity could not be verified")
var ErrProviderUnavailable = errors.New("authentication provider is unavailable")
var ErrProviderDenied = errors.New("authorization code was rejected")

type AuthProvider interface {
	AuthorizationURL(state, verifier, nonce string) (string, error)
	Exchange(ctx context.Context, code, verifier, nonce string) (domain.ExternalIdentity, error)
}

type UserFilter struct {
	CampusID          string
	CampusAdmin       bool
	CampusAdminSearch bool
	// EmailDomainSuffix is empty in wildcard mode (GOOGLE_OAUTH_ALLOWED_DOMAIN="*")
	// to allow any email domain in repository filtering.
	EmailDomainSuffix string
	Search            string
	Role              domain.Role
	IsActive          *bool
}

type UserPatch struct {
	AdminCampusID **string
	Reporter      *bool
	Reviewer      *bool
	Roles         *[]domain.Role
	DepartmentID  **string
	IsActive      *bool
}

type Repository interface {
	LockExternalIdentity(context.Context, domain.ExternalIdentity) error
	ByExternalIdentity(context.Context, domain.ExternalIdentity) (domain.User, error)
	InsertUser(context.Context, domain.ExternalIdentity, string, domain.Role) (domain.User, error)
	UpdateSnapshot(context.Context, string, domain.ExternalIdentity) error
	ByID(context.Context, string, bool) (domain.User, error)
	BySession(context.Context, string, time.Time) (domain.User, error)
	InsertSession(context.Context, string, string, time.Time) error
	RevokeSession(context.Context, string) error
	RevokeUserSessions(context.Context, string) error
	PurgeExpiredSessions(context.Context, time.Time, time.Time) (int64, error)
	UpdateUsername(context.Context, string, string) (domain.User, error)
	SetProfileCampus(context.Context, string, string) (domain.User, error)
	ListUsers(context.Context, UserFilter, pagination.Query) ([]domain.User, int64, error)
	DepartmentActive(context.Context, string) (bool, error)
	DepartmentCampus(context.Context, string) (string, error)
	CampusExists(context.Context, string) (bool, error)
	LockAdminChanges(context.Context) error
	CountActiveAdmins(context.Context) (int64, error)
	UpdateAccess(context.Context, domain.User, domain.User, string) error
}

type Transaction interface {
	WithTx(context.Context, func(context.Context) error) error
}
type Auditor interface {
	Record(context.Context, audit.Entry) error
}

type Service struct {
	repo            Repository
	tx              Transaction
	audit           Auditor
	bootstrapEmails []string
	// emailDomainSuffix is "@<domain>", or "" in wildcard mode
	// (GOOGLE_OAUTH_ALLOWED_DOMAIN="*") so domain suffix checks allow any email.
	emailDomainSuffix string
	now               func() time.Time
}

func New(repo Repository, tx Transaction, auditor Auditor, emails []string, allowedDomain string, clock func() time.Time) *Service {
	if allowedDomain == "" {
		allowedDomain = "ku.th"
	}
	// Empty suffix represents wildcard mode (GOOGLE_OAUTH_ALLOWED_DOMAIN="*"),
	// allowing any email domain in both repository filtering and strings.HasSuffix checks.
	var suffix string
	if allowedDomain != "*" {
		suffix = "@" + strings.ToLower(allowedDomain)
	}
	return &Service{repo: repo, tx: tx, audit: auditor, bootstrapEmails: emails, emailDomainSuffix: suffix, now: clock}
}

func RandomToken() string {
	bytes := make([]byte, 32)
	_, _ = rand.Read(bytes)
	return base64.RawURLEncoding.EncodeToString(bytes)
}

func hashToken(token string) string {
	hash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(hash[:])
}

func (s *Service) HandleOAuthCallback(ctx context.Context, p AuthProvider, code, verifier, nonce string) (domain.User, string, error) {
	external, err := p.Exchange(ctx, code, verifier, nonce)
	if err != nil {
		return domain.User{}, "", err
	}
	if external.Provider == "" || external.SubjectID == "" || external.Email == "" {
		return domain.User{}, "", ErrProviderIdentity
	}
	return s.login(ctx, external)
}

func (s *Service) login(ctx context.Context, external domain.ExternalIdentity) (domain.User, string, error) {
	token := RandomToken()
	var user domain.User
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockExternalIdentity(ctx, external); err != nil {
			return err
		}
		var err error
		user, err = s.userForLogin(ctx, external)
		if err != nil {
			return err
		}
		if err := s.repo.InsertSession(ctx, user.ID, hashToken(token), s.now().Add(SessionLifetime)); err != nil {
			return err
		}
		return s.record(ctx, user, user.ID, "LOGIN", nil)
	})
	if err != nil {
		return domain.User{}, "", err
	}
	return user, token, nil
}

func (s *Service) userForLogin(ctx context.Context, external domain.ExternalIdentity) (domain.User, error) {
	user, err := s.repo.ByExternalIdentity(ctx, external)
	if errors.Is(err, apperror.NotFound) {
		return s.provision(ctx, external)
	}
	if err != nil {
		return domain.User{}, err
	}
	if !user.IsActive {
		return domain.User{}, domain.ErrInactive
	}
	if err := s.repo.UpdateSnapshot(ctx, user.ID, external); err != nil {
		return domain.User{}, err
	}
	return s.repo.ByID(ctx, user.ID, false)
}

func (s *Service) provision(ctx context.Context, external domain.ExternalIdentity) (domain.User, error) {
	role := domain.Reporter
	if external.Provider == "GOOGLE" && slices.Contains(s.bootstrapEmails, strings.ToLower(external.Email)) {
		role = domain.Administrator
	}
	const sequentialAttempts = 10
	const randomAttempts = 10
	for attempt := range sequentialAttempts + randomAttempts {
		if err := ctx.Err(); err != nil {
			return domain.User{}, err
		}
		var suffix string
		switch {
		case attempt >= sequentialAttempts:
			var entropy [5]byte
			_, _ = rand.Read(entropy[:])
			suffix = hex.EncodeToString(entropy[:])
		case attempt > 0:
			suffix = strconv.Itoa(attempt)
		}
		username := domain.InitialUsername(external.Email, suffix)
		user, err := s.repo.InsertUser(ctx, external, username, role)
		if !errors.Is(err, domain.ErrUsernameTaken) {
			return user, err
		}
	}
	return domain.User{}, domain.ErrUsernameTaken
}

func (s *Service) GetMe(ctx context.Context, token string) (domain.User, error) {
	if token == "" {
		return domain.User{}, apperror.Unauthenticated
	}
	u, err := s.repo.BySession(ctx, hashToken(token), s.now())
	if errors.Is(err, apperror.NotFound) {
		return domain.User{}, apperror.Unauthenticated
	}
	return u, err
}

func (s *Service) Logout(ctx context.Context, actor domain.User, token string) error {
	return s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.RevokeSession(ctx, hashToken(token)); err != nil {
			return err
		}
		return s.record(ctx, actor, actor.ID, "LOGOUT", nil)
	})
}

func (s *Service) UpdateMyUsername(ctx context.Context, actor domain.User, input string) (domain.User, error) {
	name, err := domain.NormalizeUsername(input)
	if err != nil {
		return domain.User{}, err
	}
	var user domain.User
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		before, err := s.repo.ByID(ctx, actor.ID, true)
		if err != nil {
			return err
		}
		if !before.IsActive {
			return apperror.Unauthenticated
		}
		if before.Username == name {
			user = before
			return nil
		}
		user, err = s.repo.UpdateUsername(ctx, before.ID, name)
		if err != nil {
			return err
		}
		return s.record(ctx, before, user.ID, "UPDATE_USERNAME", map[string]any{
			"before": before.Username, "after": user.Username,
		})
	})
	return user, err
}

func (s *Service) UpdateMyCampus(ctx context.Context, actor domain.User, campusID string) (domain.User, error) {
	var user domain.User
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		before, err := s.repo.ByID(ctx, actor.ID, true)
		if err != nil {
			return err
		}
		if !before.IsActive {
			return apperror.Unauthenticated
		}
		user, err = s.repo.SetProfileCampus(ctx, actor.ID, campusID)
		if err != nil {
			return err
		}
		if before.CampusID != nil && *before.CampusID == campusID {
			return nil
		}
		return s.record(ctx, before, user.ID, "UPDATE_PROFILE_CAMPUS", map[string]any{
			"before": before.CampusID, "after": user.CampusID,
		})
	})
	return user, err
}

func (s *Service) ListAdminUsers(ctx context.Context, actor domain.User, filter UserFilter, page pagination.Query) (pagination.Result[domain.User], error) {
	if actor.IsCampusAdmin() {
		if filter.CampusID != "" && filter.CampusID != *actor.AdminCampusID {
			return pagination.Result[domain.User]{}, apperror.Forbidden
		}
		filter.CampusID = *actor.AdminCampusID
		filter.CampusAdmin = true
		filter.CampusAdminSearch = filter.Search != ""
		filter.EmailDomainSuffix = s.emailDomainSuffix
	} else if !actor.IsExclusiveAdmin() {
		return pagination.Result[domain.User]{}, apperror.Forbidden
	}
	users, total, err := s.repo.ListUsers(ctx, filter, page)
	return pagination.New(page, users, total), err
}

func (s *Service) UpdateAdminUser(ctx context.Context, actor domain.User, id string, patch UserPatch) (domain.User, error) {
	if !actor.IsExclusiveAdmin() && !actor.IsCampusAdmin() {
		return domain.User{}, apperror.Forbidden
	}
	var updated domain.User
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.repo.LockAdminChanges(ctx); err != nil {
			return err
		}
		currentActor, err := s.repo.ByID(ctx, actor.ID, false)
		if err != nil {
			return err
		}
		if !currentActor.IsExclusiveAdmin() && !currentActor.IsCampusAdmin() {
			return apperror.Forbidden
		}
		target, err := s.repo.ByID(ctx, id, true)
		if err != nil {
			return err
		}
		updated, err = s.proposedUserAccess(ctx, currentActor, target, patch)
		if err != nil {
			return err
		}
		updated, err = s.persistUserAccess(ctx, currentActor, target, updated)
		return err
	})
	return updated, err
}

func (s *Service) persistUserAccess(ctx context.Context, actor, target, updated domain.User) (domain.User, error) {
	if err := s.validateAccessChange(ctx, actor, target, updated); err != nil {
		return domain.User{}, err
	}
	if err := s.repo.UpdateAccess(ctx, target, updated, actor.ID); err != nil {
		return domain.User{}, err
	}
	result, err := s.repo.ByID(ctx, target.ID, false)
	if err != nil {
		return domain.User{}, err
	}
	return result, s.recordAccessChange(ctx, actor, target.ID, target, result)
}

func (s *Service) proposedUserAccess(ctx context.Context, actor, target domain.User, patch UserPatch) (domain.User, error) {
	if actor.IsCampusAdmin() {
		return s.applyCampusAdminPatch(ctx, actor, target, patch)
	}
	return s.applyGlobalAdminPatch(ctx, target, patch)
}

func (s *Service) recordAccessChange(ctx context.Context, actor domain.User, id string, before, after domain.User) error {
	if !after.IsActive {
		if err := s.repo.RevokeUserSessions(ctx, id); err != nil {
			return err
		}
	}
	return s.record(ctx, actor, id, "MANAGE_USER", map[string]any{
		"before": accessSnapshot(before), "after": accessSnapshot(after),
	})
}

func (s *Service) validateAccessChange(ctx context.Context, actor, before, after domain.User) error {
	if err := after.ValidateAccess(); err != nil {
		return err
	}
	if after.DepartmentID != nil && (before.DepartmentID == nil || *before.DepartmentID != *after.DepartmentID) {
		active, err := s.repo.DepartmentActive(ctx, *after.DepartmentID)
		if err != nil {
			return err
		}
		if !active {
			return domain.ErrDepartmentUnavailable
		}
	}
	return s.protectGlobalAdmin(ctx, actor, before, after)
}

func (s *Service) protectGlobalAdmin(ctx context.Context, actor, before, after domain.User) error {
	if !before.IsExclusiveAdmin() || after.IsExclusiveAdmin() {
		return nil
	}
	count, err := s.repo.CountActiveAdmins(ctx)
	if err != nil {
		return err
	}
	if err := domain.ProtectLastAdmin(before, after, count); err != nil {
		return err
	}
	if before.ID == actor.ID {
		return domain.ErrSelfAdminChange
	}
	return nil
}

func accessSnapshot(u domain.User) map[string]any {
	return map[string]any{
		"roles": u.Roles, "departmentId": u.DepartmentID, "departmentName": u.DepartmentName,
		"departmentCampusId": u.DepartmentCampusID, "adminCampusId": u.AdminCampusID,
		"reviewerCampusId": u.ReviewerCampusID, "campusId": u.CampusID, "isActive": u.IsActive,
	}
}

func (s *Service) record(ctx context.Context, actor domain.User, id, action string, details map[string]any) error {
	roles := make([]string, len(actor.Roles))
	for i, role := range actor.Roles {
		roles[i] = string(role)
	}
	return s.audit.Record(ctx, audit.Entry{
		EntityType: "USER", EntityID: id, Action: action, ActorType: "USER", ActorUserID: &actor.ID,
		ActorRoles: roles, DepartmentID: actor.DepartmentID, CampusID: actor.AdminCampusID, Details: details,
	})
}

func (s *Service) PurgeExpiredSessions(ctx context.Context) (int64, error) {
	now := s.now()
	return s.repo.PurgeExpiredSessions(ctx, now, now.Add(-24*time.Hour))
}

func (s *Service) InactiveSessionAccount(ctx context.Context, token string) (bool, error) {
	repo, ok := s.repo.(interface {
		IsInactiveSessionAccount(context.Context, string, time.Time) (bool, error)
	})
	if !ok {
		return false, nil
	}
	return repo.IsInactiveSessionAccount(ctx, hashToken(token), s.now())
}
