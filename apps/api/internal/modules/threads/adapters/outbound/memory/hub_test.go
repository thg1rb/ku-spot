package memory

import (
	"errors"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
)

func subscribe(t *testing.T, hub *Hub, ticketID, userID string) application.Subscription {
	t.Helper()
	sub, err := hub.Subscribe(ticketID, userID)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(sub.Release)
	return sub
}

func TestHubFanoutAndOverflow(t *testing.T) {
	hub := NewHub()
	hub.Publish("unviewed")
	if len(hub.rooms) != 0 {
		t.Fatal("publish allocated a room")
	}
	first := subscribe(t, hub, "first", "user")
	slow := subscribe(t, hub, "first", "user")
	other := subscribe(t, hub, "second", "user")
	for range bufferSize + 1 {
		hub.Publish("first")
		select {
		case <-first.Updates():
		default:
			t.Fatal("missing update")
		}
	}
	select {
	case <-slow.Done():
	default:
		t.Fatal("slow subscription stayed open")
	}
	select {
	case <-other.Updates():
		t.Fatal("update crossed rooms")
	default:
	}
	first.Release()
	if _, ok := hub.rooms["first"]; ok {
		t.Fatal("room retained without subscribers")
	}
	hub.Close()
	select {
	case <-other.Done():
	default:
		t.Fatal("shutdown left subscription open")
	}
	if _, err := hub.Subscribe("first", "user"); !errors.Is(err, application.ErrBrokerClosed) {
		t.Fatalf("subscribe after shutdown: %v", err)
	}
}

func TestHubLimitAcrossTickets(t *testing.T) {
	hub := NewHub()
	one := subscribe(t, hub, "first", "user")
	for range streamLimit - 1 {
		subscribe(t, hub, "second", "user")
	}
	subscribe(t, hub, "first", "other")
	if _, err := hub.Subscribe("third", "user"); !errors.Is(err, application.ErrStreamLimitReached) {
		t.Fatalf("sixth subscription: %v", err)
	}
	one.Release()
	one.Release()
	subscribe(t, hub, "third", "user")
}
