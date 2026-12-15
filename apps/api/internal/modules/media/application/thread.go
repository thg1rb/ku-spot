package application

import (
	"context"
	"errors"
	"log/slog"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	thread "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type ThreadImage struct {
	domain.ReportImage
	TicketID        string
	ThreadMessageID *string
}

type ThreadRepository interface {
	InsertThreadImage(context.Context, ThreadImage) error
	ThreadImageByID(context.Context, string) (ThreadImage, error)
	SetThreadImageExpiry(context.Context, string, time.Time) error
	ThreadImagesForBinding(context.Context, string, []string) ([]ThreadImage, error)
	BindThreadImage(context.Context, string, string, int) error
	ThreadImagesByMessageIDs(context.Context, []string) ([]ThreadImage, error)
	ExpiredThreadImageIDs(context.Context, time.Time, string, int) ([]string, error)
	LockExpiredThreadImage(context.Context, string, time.Time) (ThreadImage, error)
	DeleteThreadImage(context.Context, string) error
	Snapshot(context.Context, func(context.Context) error) error
	WithTx(context.Context, func(context.Context) error) error
}

type ThreadAccess interface {
	Access(context.Context, string, identity.User) (ticket.TicketStatus, error)
	WithWritable(context.Context, string, identity.User, func(context.Context) error) error
}

type ThreadImageService struct {
	media  *Service
	repo   ThreadRepository
	access ThreadAccess
}

func NewThreadImages(repo ThreadRepository, store ObjectStore, access ThreadAccess, now func() time.Time) *ThreadImageService {
	return &ThreadImageService{media: New(nil, store, nil, nil, now), repo: repo, access: access}
}

func ThreadPreviewURL(id string) string { return "/api/v1/media/thread-images/" + id }

func (s *ThreadImageService) StageThreadImage(ctx context.Context, actor identity.User, ticketID, name string, raw []byte) (domain.ReportImage, error) {
	if s.media.store == nil {
		return domain.ReportImage{}, ErrStorageUnavailable
	}
	status, err := s.access.Access(ctx, ticketID, actor)
	if err != nil {
		return domain.ReportImage{}, err
	}
	if status != ticket.WaitingInformation {
		return domain.ReportImage{}, thread.ErrReadOnly
	}
	data, mimeType, err := domain.SanitizeWithLimit(raw, domain.MaxThreadImageBytes)
	if err != nil {
		return domain.ReportImage{}, err
	}
	suffix := strings.ToLower(path.Ext(name))
	if (mimeType == domain.MIMEPNG && suffix != ".png") ||
		(mimeType == domain.MIMEJPEG && suffix != ".jpg" && suffix != ".jpeg") {
		return domain.ReportImage{}, domain.ErrInvalidMediaFormat
	}

	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()

	// Commit an expired reservation before writing bytes so the key is
	// discoverable by retention and the upload cannot be served or bound yet.
	var img domain.ReportImage
	err = s.access.WithWritable(ctx, ticketID, actor, func(tx context.Context) error {
		img = s.media.newStagedImage(actor.ID, name, "threads", mimeType, len(data))
		reservation := img
		reservation.ExpiresAt = &img.CreatedAt
		return s.repo.InsertThreadImage(tx, ThreadImage{ReportImage: reservation, TicketID: ticketID})
	})
	if err != nil {
		return domain.ReportImage{}, err
	}

	if err := s.media.store.Put(ctx, img.StorageKey, img.MIMEType, data); err != nil {
		s.cleanupThreadUpload(ctx, img)
		return domain.ReportImage{}, ErrStorageUnavailable
	}

	err = s.access.WithWritable(ctx, ticketID, actor, func(tx context.Context) error {
		_, err := s.repo.ThreadImageByID(tx, img.ID)
		if errors.Is(err, domain.ErrNotFound) {
			return ErrStorageUnavailable
		}
		if err != nil {
			return err
		}
		expires := s.media.now().UTC().Add(domain.StageLifetime)
		img.ExpiresAt = &expires
		return s.repo.SetThreadImageExpiry(tx, img.ID, expires)
	})
	if err != nil {
		s.cleanupThreadUpload(ctx, img)
		return domain.ReportImage{}, err
	}
	return img, nil
}

func (s *ThreadImageService) cleanupThreadUpload(ctx context.Context, img domain.ReportImage) {
	if err := s.DeleteThreadObject(context.WithoutCancel(ctx), img.StorageKey); err != nil {
		slog.Error("delete failed private thread upload", "image_id", img.ID, "error", err)
	}
}

func (s *ThreadImageService) visibleImage(ctx context.Context, viewer identity.User, id string) (ThreadImage, error) {
	var img ThreadImage
	err := s.repo.Snapshot(ctx, func(tx context.Context) error {
		var err error
		img, err = s.repo.ThreadImageByID(tx, id)
		if err != nil {
			return err
		}
		status, err := s.access.Access(tx, img.TicketID, viewer)
		if errors.Is(err, thread.ErrDenied) || errors.Is(err, ticket.ErrNotFound) {
			return domain.ErrNotFound
		}
		if err != nil {
			return err
		}
		if status != ticket.WaitingInformation && status != ticket.InProgress {
			return domain.ErrNotFound
		}
		if img.ThreadMessageID == nil && (status != ticket.WaitingInformation || viewer.ID != img.UploadedBy ||
			img.ExpiresAt == nil || !img.ExpiresAt.After(img.CreatedAt) || !img.ExpiresAt.After(s.media.now())) {
			return domain.ErrNotFound
		}
		return nil
	})
	return img, err
}

func (s *ThreadImageService) GetThreadImage(ctx context.Context, viewer *identity.User, id string) (ImageContent, error) {
	// Intentionally returns 404 (not 401 like report/activity media) to preserve private-thread non-disclosure (ADR 0020 / ADR 0031 / BR-THR-005).
	if viewer == nil || !viewer.IsActive {
		return ImageContent{}, domain.ErrNotFound
	}
	img, err := s.visibleImage(ctx, *viewer, id)
	if err != nil {
		return ImageContent{}, err
	}
	content, err := s.media.readImage(ctx, img.ReportImage, false)
	if err != nil {
		return ImageContent{}, err
	}
	// Recheck after storage I/O to catch status or membership changes during the read.
	if _, err := s.visibleImage(ctx, *viewer, id); err != nil {
		return ImageContent{}, err
	}
	return content, nil
}

func threadAttachment(img ThreadImage) thread.Image {
	return thread.Image{ID: img.ID, FileName: img.FileName, MIMEType: img.MIMEType,
		SizeBytes: img.SizeBytes, SortOrder: img.SortOrder, PreviewURL: ThreadPreviewURL(img.ID)}
}

func (s *ThreadImageService) BindToThreadMessage(ctx context.Context, actorID, ticketID, messageID string, ids []string) ([]thread.Image, error) {
	result := make([]thread.Image, 0, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	if len(ids) > domain.MaxThreadImagesPerMessage {
		return nil, domain.ErrInvalidBinding
	}
	ordered := make([]string, 0, len(ids))
	for _, raw := range ids {
		id, err := uuid.Parse(raw)
		if err != nil || len(raw) != 36 || id == uuid.Nil || slices.Contains(ordered, id.String()) {
			return nil, domain.ErrInvalidBinding
		}
		ordered = append(ordered, id.String())
	}
	rows, err := s.repo.ThreadImagesForBinding(ctx, ticketID, ordered)
	if err != nil {
		return nil, err
	}
	if len(rows) != len(ordered) {
		return nil, domain.ErrInvalidBinding
	}
	byID := make(map[string]ThreadImage, len(rows))
	now := s.media.now()
	for _, img := range rows {
		if img.UploadedBy != actorID || img.ThreadMessageID != nil || img.ExpiresAt == nil ||
			!img.ExpiresAt.After(img.CreatedAt) || !img.ExpiresAt.After(now) {
			return nil, domain.ErrInvalidBinding
		}
		byID[img.ID] = img
	}
	for order, id := range ordered {
		if err := s.repo.BindThreadImage(ctx, id, messageID, order); err != nil {
			return nil, err
		}
		img := byID[id]
		img.SortOrder = order
		result = append(result, threadAttachment(img))
	}
	return result, nil
}

func (s *ThreadImageService) ListByMessageIDs(ctx context.Context, ids []string) (map[string][]thread.Image, error) {
	result := make(map[string][]thread.Image)
	for batch := range slices.Chunk(ids, 1000) {
		rows, err := s.repo.ThreadImagesByMessageIDs(ctx, batch)
		if err != nil {
			return nil, err
		}
		for _, img := range rows {
			id := *img.ThreadMessageID
			result[id] = append(result[id], threadAttachment(img))
		}
	}
	return result, nil
}

func (s *ThreadImageService) DeleteThreadObject(ctx context.Context, key string) error {
	if s.media.store == nil {
		return ErrStorageUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	err := s.media.store.Delete(ctx, key)
	if errors.Is(err, ErrObjectNotFound) {
		return nil
	}
	if err != nil {
		return ErrStorageUnavailable
	}
	return nil
}

func (s *ThreadImageService) PurgeExpiredThreadImages(ctx context.Context) (int, error) {
	const batchSize = 100
	cutoff := s.media.now()
	cursor := uuid.Nil.String()
	var count int
	var sweepErr error
	for ctx.Err() == nil {
		ids, err := s.repo.ExpiredThreadImageIDs(ctx, cutoff, cursor, batchSize)
		if err != nil {
			return count, errors.Join(sweepErr, err)
		}
		for _, id := range ids {
			deleted, err := s.purgeThreadImage(ctx, id, cutoff)
			if err != nil {
				// Record a bounded error even if many objects fail.
				sweepErr = err
			} else if deleted {
				count++
			}
			cursor = id
		}
		if len(ids) < batchSize {
			return count, sweepErr
		}
	}
	return count, errors.Join(sweepErr, ctx.Err())
}

func (s *ThreadImageService) purgeThreadImage(ctx context.Context, id string, cutoff time.Time) (bool, error) {
	deleted := false
	err := s.repo.WithTx(ctx, func(tx context.Context) error {
		img, err := s.repo.LockExpiredThreadImage(tx, id, cutoff)
		if errors.Is(err, domain.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := s.DeleteThreadObject(tx, img.StorageKey); err != nil {
			return err
		}
		deleted = true
		return s.repo.DeleteThreadImage(tx, id)
	})
	return deleted, err
}
