package domain

import (
	"errors"
	"slices"
	"testing"
)

func TestDepartmentReplacement(t *testing.T) {
	current := []DepartmentAssignment{{DepartmentID: "done", IsCompleted: true}, {DepartmentID: "unfinished"}}
	for _, status := range []TicketStatus{Confirmed, InProgress, WaitingInformation} {
		t.Run(string(status), func(t *testing.T) {
			ticket := Ticket{Status: status}
			change, err := ticket.PlanReplacement(current, []string{"done", "done"})
			if err != nil || !change.AutoResolve || !slices.Equal(change.Removed, []string{"unfinished"}) || len(change.Added) != 0 {
				t.Fatalf("unexpected resolution plan: %+v, %v", change, err)
			}
			change, err = ticket.PlanReplacement(current, []string{"done", "new"})
			if err != nil || change.AutoResolve || !slices.Equal(change.Added, []string{"new"}) || !current[0].IsCompleted {
				t.Fatalf("unexpected replacement plan: %+v, %v", change, err)
			}
			if _, err := ticket.PlanReplacement(current, nil); !errors.Is(err, ErrDepartmentRequired) {
				t.Fatalf("expected department required, got %v", err)
			}
		})
	}
	if _, err := (Ticket{Status: Resolved}).PlanReplacement(current, []string{"done"}); !errors.Is(err, ErrFinal) {
		t.Fatalf("expected final ticket error, got %v", err)
	}
}
