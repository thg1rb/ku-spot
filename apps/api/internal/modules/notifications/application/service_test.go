package application_test

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

type stubOutbox struct {
	remaining atomic.Int32
	calls     atomic.Int32
}

func (s *stubOutbox) Enqueue(context.Context, domain.Event, string) error { return nil }

func (s *stubOutbox) DeliverNext(ctx context.Context, send func(context.Context, domain.Delivery) error) (bool, error) {
	if s.remaining.Add(-1) < 0 {
		return false, nil
	}
	s.calls.Add(1)
	err := send(ctx, domain.Delivery{
		ID: "msg", RecipientEmail: "user@ku.th", Subject: "[KU Spot] Test",
		BodyPreview: "https://ku.example/tickets/1", Payload: []byte("{}"),
	})
	if err != nil && errors.Is(ctx.Err(), context.Canceled) {
		return true, ctx.Err()
	}
	return true, nil
}

type blockingSender struct {
	started chan struct{}
}

func (b blockingSender) Send(ctx context.Context, _ email.Message) error {
	select {
	case b.started <- struct{}{}:
	default:
	}
	<-ctx.Done()
	return ctx.Err()
}

func TestServiceStopsDrainingBacklogWhenBaseContextCancelled(t *testing.T) {
	store := &stubOutbox{}
	store.remaining.Store(50)
	sender := blockingSender{started: make(chan struct{}, 1)}
	svc := application.New(store, sender, "http://localhost:3000")

	baseCtx, cancel := context.WithCancel(t.Context())
	svc.SetBaseContext(baseCtx)
	svc.Wake()

	select {
	case <-sender.started:
	case <-time.After(2 * time.Second):
		t.Fatal("expected worker to start delivering first message")
	}

	cancel()

	drainCtx, stopDrain := context.WithTimeout(t.Context(), time.Second)
	defer stopDrain()
	if err := svc.Wait(drainCtx); err != nil {
		t.Fatalf("expected Wait to finish promptly after shutdown cancel, got %v", err)
	}
	if calls := store.calls.Load(); calls != 1 {
		t.Fatalf("expected worker to stop after 1 cancelled attempt, got %d", calls)
	}
}
