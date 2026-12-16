package application

import (
	"errors"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

func TestCampusAdminPatchEmailDomain(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name, allowedDomain, email string
		want                       error
	}{
		{name: "wildcard admits Gmail", allowedDomain: "*", email: "reporter@gmail.com"},
		{name: "KU domain rejects Gmail", allowedDomain: "ku.th", email: "reporter@gmail.com", want: apperror.Forbidden},
		{name: "KU domain is case insensitive", allowedDomain: "ku.th", email: "reporter@KU.TH"},
		{name: "KU domain excludes subdomains", allowedDomain: "ku.th", email: "reporter@sub.ku.th", want: apperror.Forbidden},
		{name: "empty setting defaults to KU", email: "reporter@gmail.com", want: apperror.Forbidden},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			campus := "bkn"
			actor := domain.User{Roles: []domain.Role{domain.CampusAdministrator}, AdminCampusID: &campus}
			target := domain.User{Roles: []domain.Role{domain.Reporter}, IsActive: true, Email: tt.email}
			reviewer := true
			service := New(nil, nil, nil, nil, tt.allowedDomain, nil)

			updated, err := service.applyCampusAdminPatch(t.Context(), actor, target, UserPatch{Reviewer: &reviewer})
			if !errors.Is(err, tt.want) {
				t.Fatalf("patch error = %v, want %v", err, tt.want)
			}
			if err == nil && (updated.ReviewerCampusID == nil || *updated.ReviewerCampusID != campus) {
				t.Fatalf("reviewer campus = %v, want %s", updated.ReviewerCampusID, campus)
			}
		})
	}
}
