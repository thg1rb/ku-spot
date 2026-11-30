package domain

import (
	"errors"
	"testing"
	"time"
)

func TestDepartmentTransitions(t *testing.T) {
	now := time.Now()
	for _, tc := range []struct {
		from   TicketStatus
		resume bool
		want   error
	}{
		{Confirmed, false, nil}, {WaitingInformation, true, nil}, {WaitingInformation, false, ErrTransition},
		{InProgress, true, ErrTransition}, {Resolved, false, ErrFinal}, {Resolved, true, ErrFinal},
	} {
		ticket := Ticket{Status: tc.from}
		action := ticket.Start
		if tc.resume {
			action = ticket.Resume
		}
		if err := action(now); !errors.Is(err, tc.want) {
			t.Fatalf("status %s: %v", tc.from, err)
		}
		if tc.want == nil && (ticket.Status != InProgress || !ticket.UpdatedAt.Equal(now)) {
			t.Fatalf("unexpected transition: %+v", ticket)
		}
	}
}

func TestDepartmentCompletionRules(t *testing.T) {
	now := time.Now()
	ticket := Ticket{Status: InProgress}
	assignments := []DepartmentAssignment{{DepartmentID: "first", Name: "First"}, {DepartmentID: "second", Name: "Second"}}
	if _, err := ticket.CheckDepartment("third", assignments, false); !errors.Is(err, ErrUnassigned) {
		t.Fatal(err)
	}
	if _, err := ticket.CheckDepartment("first", assignments, true); !errors.Is(err, ErrSeparationOfDuties) {
		t.Fatal(err)
	}
	if ticket.ResolveCompleted(nil, now) {
		t.Fatal("unassigned ticket resolved")
	}
	note := "Fixed"
	if err := ticket.Complete(&assignments[0], "actor", &note, now); err != nil {
		t.Fatal(err)
	}
	if err := ticket.Complete(&assignments[0], "actor", nil, now); !errors.Is(err, ErrAlreadyCompleted) {
		t.Fatal(err)
	}
	if ticket.ResolveCompleted(assignments, now) {
		t.Fatal("resolved while assigned work remains")
	}
	if err := ticket.Complete(&assignments[1], "actor", nil, now); err != nil {
		t.Fatal(err)
	}
	if !ticket.ResolveCompleted(assignments, now) || ticket.ResolvedAt == nil || *ticket.ResolutionSummary != "First: Fixed" {
		t.Fatalf("not resolved: %+v", ticket)
	}
	if ticket.ResolveCompleted(assignments, now) || !errors.Is(ticket.RequireActive(), ErrFinal) {
		t.Fatal("resolved ticket accepted an active operation")
	}
}
