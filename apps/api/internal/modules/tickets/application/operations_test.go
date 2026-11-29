package application

import (
	"context"
	"testing"
	"time"
)

type panicNotification struct{}

func (panicNotification) OnResolved(context.Context, string) {
	panic("test notification failure")
}

func TestDispatchRecoversAndDrainsPanickingNotification(t *testing.T) {
	s := New(nil, nil, nil, nil, panicNotification{}, time.Now)
	s.dispatch(t.Context(), "ticket")
	if err := s.Wait(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(s.slots) != 0 {
		t.Fatal("notification semaphore slot was not released")
	}
}
