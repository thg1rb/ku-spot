package domain

import (
	"errors"
	"testing"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

func TestAuthor(t *testing.T) {
	department := "department"
	staff := []identity.Role{identity.Staff}
	reviewer := []identity.Role{identity.Reviewer}
	reviewerStaff := []identity.Role{identity.Reviewer, identity.Staff}
	reviewerReporter := []identity.Role{identity.Reviewer, identity.Reporter}
	staffReporter := []identity.Role{identity.Staff, identity.Reporter}
	for _, test := range []struct {
		name                         string
		roles                        []identity.Role
		department                   *string
		assigned, reporter, inactive bool
		participant                  identity.Role
		requestError                 error
	}{
		{name: "reviewer", roles: reviewer, requestError: ErrDenied},
		{name: "reviewer on own ticket", roles: reviewerReporter, reporter: true, participant: identity.Reporter, requestError: ErrDenied},
		{name: "reporter on another ticket", roles: []identity.Role{identity.Reporter}, requestError: ErrDenied},
		{name: "assigned staff", roles: staff, department: &department, assigned: true, participant: identity.Staff},
		{name: "reviewer with assigned staff role", roles: reviewerStaff, department: &department, assigned: true, participant: identity.Staff},
		{name: "assigned staff on own ticket", roles: staffReporter, department: &department, assigned: true, reporter: true, participant: identity.Reporter, requestError: ticket.ErrSeparationOfDuties},
		{name: "unassigned staff", roles: staff, department: &department, requestError: ErrDenied},
		{name: "staff with no department", roles: staff, assigned: true, requestError: ErrDenied},
		{name: "admin", roles: []identity.Role{identity.Administrator, identity.Staff}, department: &department, assigned: true, reporter: true, requestError: ErrDenied},
		{name: "inactive staff", roles: staff, department: &department, assigned: true, inactive: true, requestError: ErrDenied},
	} {
		t.Run(test.name, func(t *testing.T) {
			actor := identity.User{IsActive: !test.inactive, Roles: test.roles, DepartmentID: test.department}
			for _, request := range []bool{false, true} {
				wantRole, wantErr := test.participant, error(nil)
				if wantRole == "" {
					wantErr = ErrDenied
				}
				if request {
					wantRole, wantErr = "", test.requestError
					if wantErr == nil {
						wantRole = identity.Staff
					}
				}
				var wantDepartment *string
				if wantRole == identity.Staff {
					wantDepartment = &department
				}
				role, dept, err := Author(actor, test.reporter, test.assigned, request)
				if role != wantRole || dept != wantDepartment || !errors.Is(err, wantErr) {
					t.Errorf("request=%t: Author() = (%q, %v, %v), want (%q, %v, %v)", request, role, dept, err, wantRole, wantDepartment, wantErr)
				}
			}
		})
	}
}
