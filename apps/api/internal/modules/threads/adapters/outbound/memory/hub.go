package memory

import (
	"sync"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
)

const (
	streamLimit = 5
	bufferSize  = 16
)

type Hub struct {
	mu     sync.Mutex
	closed bool
	rooms  map[string]map[*subscription]struct{}
	active map[string]int
}

func NewHub() *Hub {
	return &Hub{rooms: make(map[string]map[*subscription]struct{}), active: make(map[string]int)}
}

type subscription struct {
	hub              *Hub
	ticketID, userID string
	updates, done    chan struct{}
	release          sync.Once
}

func (s *subscription) Updates() <-chan struct{} { return s.updates }
func (s *subscription) Done() <-chan struct{}    { return s.done }

func (h *Hub) Subscribe(ticketID, userID string) (application.Subscription, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return nil, application.ErrBrokerClosed
	}
	if h.active[userID] >= streamLimit {
		return nil, application.ErrStreamLimitReached
	}
	room := h.rooms[ticketID]
	if room == nil {
		room = make(map[*subscription]struct{})
		h.rooms[ticketID] = room
	}
	s := &subscription{
		hub: h, ticketID: ticketID, userID: userID,
		updates: make(chan struct{}, bufferSize), done: make(chan struct{}),
	}
	room[s] = struct{}{}
	h.active[userID]++
	return s, nil
}

func (h *Hub) Publish(ticketID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.rooms[ticketID] {
		select {
		case s.updates <- struct{}{}:
		default:
			h.stop(s)
		}
	}
}

func (h *Hub) stop(s *subscription) {
	room := h.rooms[s.ticketID]
	if _, ok := room[s]; !ok {
		return
	}
	close(s.done)
	delete(room, s)
	if len(room) == 0 {
		delete(h.rooms, s.ticketID)
	}
}

func (s *subscription) Release() {
	s.release.Do(func() {
		h := s.hub
		h.mu.Lock()
		defer h.mu.Unlock()
		h.stop(s)
		h.active[s.userID]--
		if h.active[s.userID] == 0 {
			delete(h.active, s.userID)
		}
	})
}

func (h *Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.closed = true
	for _, room := range h.rooms {
		for s := range room {
			h.stop(s)
		}
	}
}
