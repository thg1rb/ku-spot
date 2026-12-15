package application

import (
	"context"
	"errors"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

var (
	ErrStreamLimitReached = errors.New("private thread stream limit reached")
	ErrBrokerClosed       = errors.New("private thread stream broker closed")
	ErrUnknownCursor      = errors.New("unknown private thread cursor")
)

type LivePublisher interface {
	Publish(ticketID string)
}

type Broker interface {
	LivePublisher
	Subscribe(ticketID, userID string) (Subscription, error)
}

type Subscription interface {
	Updates() <-chan struct{}
	Done() <-chan struct{}
	Release()
}

type CursorReader interface {
	ListAfter(ctx context.Context, ticketID, afterID string) ([]domain.Message, error)
}

type SessionReader func(context.Context) (identity.User, error)

type LiveReader struct {
	Thread  Service
	Cursors CursorReader
}

func (r LiveReader) Admit(ctx context.Context, ticketID string, actor identity.User) error {
	return r.Thread.Store.Snapshot(ctx, func(tx context.Context) error {
		status, err := r.Thread.Access(tx, ticketID, actor)
		if err == nil && status != ticket.WaitingInformation {
			return domain.ErrReadOnly
		}
		return err
	})
}

// Read checks the current session and Ticket access in the same snapshot as the messages.
func (r LiveReader) Read(ctx context.Context, ticketID, userID, afterID string, session SessionReader) (Thread, error) {
	var result Thread
	err := r.Thread.Store.Snapshot(ctx, func(tx context.Context) error {
		actor, err := session(tx)
		if err != nil {
			return err
		}
		if actor.ID != userID {
			return domain.ErrDenied
		}
		status, err := r.Thread.Access(tx, ticketID, actor)
		if err != nil {
			return err
		}
		result.TicketStatus = status
		if status != ticket.WaitingInformation && status != ticket.InProgress {
			return nil
		}
		if afterID == "" {
			result.Messages, err = r.Thread.Store.List(tx, ticketID)
		} else {
			result.Messages, err = r.Cursors.ListAfter(tx, ticketID, afterID)
		}
		if err != nil {
			return err
		}
		result.CanPost = status == ticket.WaitingInformation
		result.CanView = result.CanPost || afterID != "" || len(result.Messages) > 0
		return r.Thread.hydrateThreadImages(tx, result.Messages)
	})
	return result, err
}
