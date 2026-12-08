package application

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/templates"
)

type Outbox interface {
	Enqueue(context.Context, domain.Event, string) error
	DeliverNext(context.Context, func(context.Context, domain.Delivery) error) (bool, error)
}

type Service struct {
	store    Outbox
	sender   email.Sender
	evidence EvidenceImageReader
	baseURL  string
	mu       sync.Mutex
	baseCtx  context.Context
	running  bool
	wake     bool
	done     chan struct{}
}

func New(store Outbox, sender email.Sender, baseURL string) *Service {
	return &Service{store: store, sender: sender, baseURL: baseURL, baseCtx: context.Background()}
}

// SetBaseContext binds background outbox workers to the server shutdown context.
func (s *Service) SetBaseContext(ctx context.Context) {
	if ctx == nil {
		return
	}
	s.mu.Lock()
	s.baseCtx = ctx
	s.mu.Unlock()
}

func (s *Service) context() context.Context {
	s.mu.Lock()
	ctx := s.baseCtx
	s.mu.Unlock()
	if ctx == nil {
		return context.Background()
	}
	return ctx
}

func (s *Service) Enqueue(ctx context.Context, event domain.Event) error {
	return s.store.Enqueue(ctx, event, s.baseURL)
}

func (s *Service) Wake() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.baseCtx != nil && s.baseCtx.Err() != nil {
		return
	}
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
		base := s.context()
		s.mu.Lock()
		if !s.wake || base.Err() != nil {
			s.wake = false
			s.running = false
			close(s.done)
			s.mu.Unlock()
			return
		}
		s.wake = false
		s.mu.Unlock()
		s.deliverBatch(base)
	}
}

func (s *Service) deliverBatch(base context.Context) {
	for range 100 {
		if base.Err() != nil {
			break
		}
		ctx, cancel := context.WithTimeout(base, 20*time.Second)
		delivered, err := s.store.DeliverNext(ctx, s.send)
		cancel()
		if err != nil {
			if errors.Is(err, context.Canceled) && base.Err() != nil {
				break
			}
			slog.Error("process email outbox", "error_type", "outbox_database_error")
		}
		if err != nil || !delivered {
			break
		}
	}
}

func (s *Service) send(ctx context.Context, row domain.Delivery) error {
	images, cids := s.prepareImages(ctx, row, inlineByteBudget)
	plain, rich, err := templates.RenderWithImages(row.EventType, row.Subject, row.BodyPreview, row.Payload, cids)
	if err != nil {
		return errors.New("email rendering failed")
	}
	msg := email.Message{
		ID: row.ID, To: row.RecipientEmail, Subject: row.Subject, TextBody: plain, HTMLBody: rich, InlineImages: images,
	}
	sendCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	err = s.sender.Send(sendCtx, msg)
	if err == nil {
		return nil
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return ctx.Err()
	}
	if errors.Is(sendCtx.Err(), context.DeadlineExceeded) {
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
