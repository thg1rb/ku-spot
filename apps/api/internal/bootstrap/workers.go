package bootstrap

import (
	"context"
	"errors"

	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
)

func (a *Application) Drain(ctx context.Context) error {
	var err error
	if a.review != nil {
		err = errors.Join(err, a.review.Wait(ctx))
	}
	if a.tickets != nil {
		err = errors.Join(err, a.tickets.Wait(ctx))
	}
	if a.maintenance.reports != nil {
		err = errors.Join(err, a.maintenance.reports.WaitTriage(ctx))
	}
	if a.notifications != nil {
		err = errors.Join(err, a.notifications.Wait(ctx))
	}
	if a.threadPurger != nil {
		err = errors.Join(err, a.threadPurger.Wait(ctx))
	}
	return err
}

type emailHooks struct{ *notifications.Service }

func (h emailHooks) OnMajorEvent(context.Context, review.MajorEvent) {
	h.Wake() //nolint:contextcheck // Outbox delivery is owned by the service lifecycle.
}

func closeThreadHub(hub interface{ Close() }) func() error {
	return func() error {
		hub.Close()
		return nil
	}
}
