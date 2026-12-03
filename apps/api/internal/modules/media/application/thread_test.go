package application_test

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"testing"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	thread "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type threadImageRepo struct {
	application.ThreadRepository
	image   application.ThreadImage
	missing bool
}

func (r *threadImageRepo) InsertThreadImage(_ context.Context, img application.ThreadImage) error {
	r.image = img
	return nil
}

func (r *threadImageRepo) ThreadImageByID(context.Context, string) (application.ThreadImage, error) {
	if r.missing {
		return application.ThreadImage{}, domain.ErrNotFound
	}
	return r.image, nil
}

func (r *threadImageRepo) SetThreadImageExpiry(_ context.Context, _ string, expires time.Time) error {
	r.image.ExpiresAt = &expires
	return nil
}

type threadImageAccess struct {
	status  ticket.TicketStatus
	err     error
	writing bool
}

func (a *threadImageAccess) Access(context.Context, string, identity.User) (ticket.TicketStatus, error) {
	return a.status, a.err
}

func (a *threadImageAccess) WithWritable(ctx context.Context, _ string, _ identity.User, run func(context.Context) error) error {
	if a.err != nil {
		return a.err
	}
	if a.status != ticket.WaitingInformation {
		return thread.ErrReadOnly
	}
	a.writing = true
	defer func() { a.writing = false }()
	return run(ctx)
}

type threadImageObjects struct {
	application.ObjectStore
	put    func(context.Context, string) error
	delete func(context.Context, string) error
}

func (o threadImageObjects) Put(ctx context.Context, key, _ string, _ []byte) error {
	return o.put(ctx, key)
}

func (o threadImageObjects) Delete(ctx context.Context, key string) error {
	return o.delete(ctx, key)
}

func TestStageThreadImageUploadOutsideTicketLock(t *testing.T) {
	var raw bytes.Buffer
	if err := png.Encode(&raw, image.NewGray(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name            string
		statusDuringPut ticket.TicketStatus
		swept           bool
		putFails        bool
		wantErr         error
	}{
		{name: "activate"},
		{name: "ticket resumed", statusDuringPut: ticket.InProgress, wantErr: thread.ErrReadOnly},
		{name: "ticket resolved", statusDuringPut: ticket.Resolved, wantErr: thread.ErrReadOnly},
		{name: "reservation swept", swept: true, wantErr: application.ErrStorageUnavailable},
		{name: "put timed out", putFails: true, wantErr: application.ErrStorageUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			now := time.Date(2026, time.December, 3, 0, 0, 0, 0, time.UTC)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			access := &threadImageAccess{status: ticket.WaitingInformation}
			repo := &threadImageRepo{}
			var uploaded, deleted string
			store := threadImageObjects{
				put: func(putCtx context.Context, key string) error {
					if access.writing {
						t.Error("storage put ran inside the write transaction")
					}
					if _, ok := putCtx.Deadline(); !ok {
						t.Error("storage put must have a bounded request context")
					}
					if repo.image.ExpiresAt == nil || !repo.image.ExpiresAt.Equal(repo.image.CreatedAt) {
						t.Fatal("reservation must be expired during put")
					}
					uploaded = key
					now = now.Add(time.Second)
					if tc.statusDuringPut != "" {
						access.status = tc.statusDuringPut
					}
					repo.missing = tc.swept
					if tc.putFails {
						cancel()
						return context.DeadlineExceeded
					}
					return nil
				},
				delete: func(cleanupCtx context.Context, key string) error {
					if access.writing || cleanupCtx.Err() != nil {
						t.Error("cleanup must run outside the transaction even if the request was canceled")
					}
					deleted = key
					return application.ErrObjectNotFound
				},
			}

			service := application.NewThreadImages(repo, store, access, func() time.Time { return now })
			img, err := service.StageThreadImage(ctx, identity.User{ID: "actor"}, "ticket", "photo.png", raw.Bytes())
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("stage: got %v, want %v", err, tc.wantErr)
			}
			if uploaded == "" || uploaded != repo.image.StorageKey {
				t.Fatalf("put key = %q, reservation key = %q", uploaded, repo.image.StorageKey)
			}
			if tc.wantErr != nil {
				if deleted != uploaded {
					t.Fatalf("delete key = %q, want %q", deleted, uploaded)
				}
				return
			}
			wantExpiry := now.Add(domain.StageLifetime)
			if deleted != "" || img.ExpiresAt == nil || !img.ExpiresAt.Equal(wantExpiry) ||
				repo.image.ExpiresAt == nil || !repo.image.ExpiresAt.Equal(wantExpiry) {
				t.Fatalf("activation: delete=%q, returned expiry=%v, saved expiry=%v", deleted, img.ExpiresAt, repo.image.ExpiresAt)
			}
		})
	}
}

func TestStageThreadImageErrorPrecedence(t *testing.T) {
	for _, tc := range []struct {
		name   string
		store  application.ObjectStore
		access threadImageAccess
		want   error
	}{
		{"storage unavailable", nil, threadImageAccess{err: thread.ErrDenied}, application.ErrStorageUnavailable},
		{"access denied", threadImageObjects{}, threadImageAccess{err: thread.ErrDenied}, thread.ErrDenied},
		{"ticket missing", threadImageObjects{}, threadImageAccess{err: ticket.ErrNotFound}, ticket.ErrNotFound},
		{"thread read-only", threadImageObjects{}, threadImageAccess{status: ticket.InProgress}, thread.ErrReadOnly},
		{"invalid media", threadImageObjects{}, threadImageAccess{status: ticket.WaitingInformation}, domain.ErrInvalidMediaFormat},
	} {
		t.Run(tc.name, func(t *testing.T) {
			service := application.NewThreadImages(nil, tc.store, &tc.access, time.Now)
			_, err := service.StageThreadImage(t.Context(), identity.User{}, "ticket", "bad.png", []byte("invalid"))
			if !errors.Is(err, tc.want) {
				t.Fatalf("stage invalid media: got %v, want %v", err, tc.want)
			}
		})
	}
}
