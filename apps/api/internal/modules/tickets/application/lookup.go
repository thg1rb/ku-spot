package application

import (
	"context"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type Lookup interface {
	Lock(context.Context, string) (domain.Ticket, error)
}

type ActiveTickets struct{ Lookup }

func (t ActiveTickets) RequireActiveTicket(ctx context.Context, id string) error {
	ticket, err := t.Lock(ctx, id)
	if err != nil {
		return err
	}
	return ticket.RequireActive()
}
