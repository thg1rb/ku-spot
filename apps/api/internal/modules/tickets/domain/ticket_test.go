package domain

import (
	"errors"
	"slices"
	"testing"
	"time"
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

func TestUndoCompletion(t *testing.T) {
	now := time.Now()
	by, note := "staff", "Fixed"
	for _, test := range []struct {
		status    TicketStatus
		completed bool
		want      error
	}{
		{InProgress, true, nil},
		{WaitingInformation, true, nil},
		{Resolved, true, ErrFinal},
		{Resolved, false, ErrFinal},
		{InProgress, false, ErrNotCompleted},
		{Confirmed, false, ErrNotCompleted},
	} {
		ticket := Ticket{Status: test.status}
		assignment := DepartmentAssignment{IsCompleted: test.completed}
		if test.completed {
			assignment.CompletedAt, assignment.CompletedBy, assignment.CompletionNote = &now, &by, &note
		}
		before := assignment
		if err := ticket.UndoCompletion(&assignment); !errors.Is(err, test.want) {
			t.Fatalf("%s (completed=%t): undo returned %v, want %v", test.status, test.completed, err, test.want)
		}
		if ticket.Status != test.status {
			t.Fatalf("undo changed ticket status: %s", ticket.Status)
		}
		if test.want != nil && assignment != before {
			t.Fatalf("failed undo modified assignment: %+v", assignment)
		}
		if test.want == nil && assignment != (DepartmentAssignment{}) {
			t.Fatalf("undo did not clear completion: %+v", assignment)
		}
	}
}
