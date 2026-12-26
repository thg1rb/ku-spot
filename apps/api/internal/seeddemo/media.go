package seeddemo

import (
	"bytes"
	"context"
	"errors"
	"log"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
)

// Preserve the previous object until PostgreSQL accepts its replacement.
func (s *seed) upload(key string, data []byte) error {
	old, err := s.store.Get(s.ctx, key)
	if err != nil && !errors.Is(err, storage.ErrObjectNotFound) {
		return err
	}
	if bytes.Equal(old, data) {
		return nil
	}
	s.backups[key] = old
	if err := s.store.Put(s.ctx, key, "image/jpeg", data); err != nil {
		return err
	}
	s.uploads++
	return nil
}

func (s *seed) restore(parent context.Context) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), time.Minute)
	defer cancel()
	for key, old := range s.backups {
		var err error
		if old == nil {
			err = s.store.Delete(ctx, key)
		} else {
			err = s.store.Put(ctx, key, "image/jpeg", old)
		}
		if err != nil {
			log.Printf("restore demo image %s: %v", key, err)
		}
	}
}
