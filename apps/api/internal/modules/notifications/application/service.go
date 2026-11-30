package application

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

type Outbox interface {
	Enqueue(context.Context, domain.Event, string) error
	DeliverNext(context.Context, func(context.Context, email.Message) error) (bool, error)
}

type Service struct {
	store   Outbox
	sender  email.Sender
	baseURL string
	mu      sync.Mutex
	running bool
	wake    bool
	done    chan struct{}
}

func New(store Outbox, sender email.Sender, baseURL string) *Service {
	return &Service{store: store, sender: sender, baseURL: baseURL}
}

func (s *Service) Enqueue(ctx context.Context, event domain.Event) error {
	return s.store.Enqueue(ctx, event, s.baseURL)
}

func (s *Service) Wake() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.wake = true
	if s.running {
		return
	}
	s.running = true
	s.done = make(chan struct{})
	go s.run()
}

func (s *Service) run() {
	for {
		s.mu.Lock()
		if !s.wake {
			s.running = false
			close(s.done)
			s.mu.Unlock()
			return
		}
		s.wake = false
		s.mu.Unlock()
		for range 100 {
			ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
			delivered, err := s.store.DeliverNext(ctx, s.send)
			cancel()
			if err != nil {
				slog.Error("process email outbox", "error_type", "outbox_database_error")
			}
			if err != nil || !delivered {
				break
			}
		}
	}
}

func (s *Service) send(ctx context.Context, msg email.Message) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	err := s.sender.Send(ctx, msg)
	if err == nil {
		return nil
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return errors.New("email delivery timed out")
	}
	return errors.New("email sender rejected delivery")
}

func (s *Service) Wait(ctx context.Context) error {
	s.mu.Lock()
	done := s.done
	s.mu.Unlock()
	if done == nil {
		return nil
	}
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
