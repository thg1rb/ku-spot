package application

import (
	"context"

	"errors"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"strings"
	"testing"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type panicNotification struct{}

func (panicNotification) Enqueue(context.Context, notifications.Event) error { return nil }

func (panicNotification) OnMajorEvent(context.Context, notifications.Event) {
	panic("test notification failure")
}

func TestDispatchRecoversAndDrainsPanickingNotification(t *testing.T) {
	s := New(nil, nil, nil, nil, panicNotification{}, time.Now)
	s.dispatch(t.Context(), notifications.Event{Type: notifications.Resolved, TicketID: "ticket"})
	if err := s.Wait(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(s.slots) != 0 {
		t.Fatal("notification semaphore slot was not released")
	}
}

type noopTx struct{}

func (noopTx) WithTx(ctx context.Context, fn func(context.Context) error) error { return fn(ctx) }

type affectedStore struct {
	Store
	status     domain.TicketStatus
	shareCalls int
	lockCalls  int
	setCalls   int
}

func (s *affectedStore) Lock(context.Context, string) (domain.Ticket, error) {
	s.lockCalls++
	return domain.Ticket{}, errors.New("unexpected exclusive Lock on Affected")
}

func (s *affectedStore) LockStatusForShare(context.Context, string) (domain.TicketStatus, error) {
	s.shareCalls++
	return s.status, nil
}

func (s *affectedStore) SetAffected(_ context.Context, _, _ string, mark bool) (int64, error) {
	s.setCalls++
	if mark {
		return 1, nil
	}
	return 0, nil
}

func TestAffectedUsesShareLock(t *testing.T) {
	actor := identity.User{ID: "user-1", IsActive: true, Roles: []identity.Role{identity.Reporter}}
	store := &affectedStore{status: domain.InProgress}
	s := New(store, noopTx{}, nil, nil, nil, time.Now)

	got, err := s.Affected(t.Context(), actor, "ticket-1", true)
	if err != nil {
		t.Fatalf("expected active ticket toggle to succeed: %v", err)
	}
	if got.TicketID != "ticket-1" || !got.Marked || got.AffectedCount != 1 {
		t.Fatalf("unexpected affected result: %+v", got)
	}
	if store.shareCalls != 1 || store.lockCalls != 0 || store.setCalls != 1 {
		t.Fatalf("expected FOR SHARE lock only: share=%d lock=%d set=%d", store.shareCalls, store.lockCalls, store.setCalls)
	}

	store.status = domain.Resolved
	if _, err := s.Affected(t.Context(), actor, "ticket-1", false); !errors.Is(err, domain.ErrFinal) {
		t.Fatalf("expected ErrFinal on resolved ticket, got %v", err)
	}
	if store.shareCalls != 2 || store.lockCalls != 0 || store.setCalls != 1 {
		t.Fatalf("expected resolved toggle to fail after FOR SHARE without SetAffected: share=%d lock=%d set=%d", store.shareCalls, store.lockCalls, store.setCalls)
	}
}

func TestUndoCompletionRejectsInvalidReasonBeforeTransaction(t *testing.T) {
	departmentID := "department"
	actor := identity.User{ID: "staff", IsActive: true, Roles: []identity.Role{identity.Staff}, DepartmentID: &departmentID}
	service := New(nil, nil, nil, nil, nil, time.Now)
	for _, reason := range []string{"", "  \u2003 ", "reason\x00here", strings.Repeat("🔧", 2001)} {
		if _, err := service.Operate(t.Context(), actor, "ticket", UndoComplete, reason, nil); !errors.Is(err, ErrValidation) {
			t.Fatalf("invalid reason accepted: %v", err)
		}
	}
}
