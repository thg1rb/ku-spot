package application

import (
	"context"
	"errors"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type lookupFunc func(context.Context, string) (domain.TicketStatus, error)

func (f lookupFunc) LockStatusForShare(ctx context.Context, id string) (domain.TicketStatus, error) {
	return f(ctx, id)
}

func TestRequireActiveTicket(t *testing.T) {
	for _, tc := range []struct {
		name            string
		status          domain.TicketStatus
		lookupErr, want error
	}{
		{"confirmed", domain.Confirmed, nil, nil},
		{"in progress", domain.InProgress, nil, nil},
		{"waiting", domain.WaitingInformation, nil, nil},
		{"resolved", domain.Resolved, nil, domain.ErrFinal},
		{"missing", "", domain.ErrNotFound, domain.ErrNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			lookup := ActiveTickets{Lookup: lookupFunc(func(ctx context.Context, id string) (domain.TicketStatus, error) {
				if ctx != t.Context() || id != "ticket" {
					t.Fatalf("unexpected lookup: %s", id)
				}
				return tc.status, tc.lookupErr
			})}
			if err := lookup.RequireActiveTicket(t.Context(), "ticket"); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}
