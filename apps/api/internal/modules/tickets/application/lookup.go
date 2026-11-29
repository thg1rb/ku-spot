package application

import (
	"context"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type Lookup interface {
	LockStatusForShare(context.Context, string) (domain.TicketStatus, error)
}

type ActiveTickets struct{ Lookup }

func (t ActiveTickets) RequireActiveTicket(ctx context.Context, id string) error {
	status, err := t.LockStatusForShare(ctx, id)
	if err != nil {
		return err
	}
	return (domain.Ticket{Status: status}).RequireActive()
}
