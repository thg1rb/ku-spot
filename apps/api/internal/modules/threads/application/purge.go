package application

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
)

type PurgeStore interface {
	WithTx(context.Context, func(context.Context) error) error
	ResolvedWithThread(context.Context, string, int) ([]string, error)
	ThreadObjectKeys(context.Context, string) ([]string, error)
	DeleteResolvedThread(context.Context, string) (messages, images int64, err error)
}

type ThreadObjectDeleter interface {
	DeleteThreadObject(context.Context, string) error
}

type Purger struct {
	store   PurgeStore
	objects ThreadObjectDeleter
	audit   Audit
	mu      sync.Mutex
	base    context.Context
	pending bool
	done    chan struct{}
}

func NewPurger(store PurgeStore, objects ThreadObjectDeleter, audit Audit) *Purger {
	return &Purger{store: store, objects: objects, audit: audit, base: context.Background()}
}

func (p *Purger) SetBaseContext(ctx context.Context) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.base = ctx
}

func (p *Purger) Wake() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.base.Err() != nil {
		return
	}
	p.pending = true
	if p.done != nil {
		return
	}
	p.done = make(chan struct{})
	go p.run()
}

func (p *Purger) run() {
	for {
		p.mu.Lock()
		base := p.base
		if !p.pending || base.Err() != nil {
			close(p.done)
			p.done = nil
			p.pending = false
			p.mu.Unlock()
			return
		}
		p.pending = false
		p.mu.Unlock()
		if err := p.PurgeResolvedThreads(base); err != nil && base.Err() == nil {
			slog.Error("private thread purge will retry")
		}
	}
}

func (p *Purger) Wait(ctx context.Context) error {
	p.mu.Lock()
	done := p.done
	p.mu.Unlock()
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

func (p *Purger) PurgeResolvedThreads(ctx context.Context) error {
	const batchSize = 100
	cursor := uuid.Nil.String()
	var sweepErr error
	for ctx.Err() == nil {
		queryCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		ids, err := p.store.ResolvedWithThread(queryCtx, cursor, batchSize)
		cancel()
		if err != nil {
			return errors.Join(sweepErr, err)
		}
		for _, id := range ids {
			if err := p.purge(ctx, id); err != nil {
				sweepErr = err
				slog.Warn("private thread purge deferred", "ticket_id", id)
			}
			cursor = id
		}
		if len(ids) < batchSize {
			return sweepErr
		}
	}
	return errors.Join(sweepErr, ctx.Err())
}

func (p *Purger) purge(ctx context.Context, id string) error {
	queryCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	keys, err := p.store.ThreadObjectKeys(queryCtx, id)
	cancel()
	if err != nil {
		return err
	}
	for _, key := range keys {
		if err := p.objects.DeleteThreadObject(ctx, key); err != nil {
			return err
		}
	}
	writeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return p.store.WithTx(writeCtx, func(tx context.Context) error {
		messages, images, err := p.store.DeleteResolvedThread(tx, id)
		if err != nil || messages+images == 0 {
			return err
		}
		return p.audit.Record(tx, audit.Entry{Action: "PURGE_RESOLVED_THREAD", EntityType: "TICKET", EntityID: id,
			ActorType: "SYSTEM", Details: map[string]any{"messagesDeleted": messages, "imagesDeleted": images}})
	})
}
