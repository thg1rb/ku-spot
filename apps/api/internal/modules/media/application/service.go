package application

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

var (
	ErrObjectNotFound     = errors.New("storage object not found")
	ErrStorageUnavailable = errors.New("media storage unavailable")
	ErrAdminOperational   = errors.New("administrators cannot perform operational actions")
)

type ObjectStore interface {
	Put(ctx context.Context, key, contentType string, data []byte) error
	Get(ctx context.Context, key string) ([]byte, error)
	Delete(ctx context.Context, key string) error
	EnsureBucket(ctx context.Context) error
}

type Repository interface {
	Insert(ctx context.Context, img domain.ReportImage) error
	ByID(ctx context.Context, id string) (domain.ReportImage, error)
	LockForBinding(ctx context.Context, reportID string, ids []string) ([]domain.ReportImage, error)
	Bind(ctx context.Context, reportID, id string, sortOrder int) error
	DeleteAttachments(ctx context.Context, reportID string, ids []string) error
	ListByReportIDs(ctx context.Context, reportIDs []string) ([]domain.ReportImage, error)
	DeleteExpired(ctx context.Context, cutoff time.Time, limit int) ([]string, error)
}

type Transaction interface {
	WithTx(context.Context, func(context.Context) error) error
}

type ReportVisibilityResolver interface {
	ResolveReportVisibility(ctx context.Context, reportID string) (domain.Visibility, error)
}

type Service struct {
	repo    Repository
	store   ObjectStore
	tx      Transaction
	reports ReportVisibilityResolver
	now     func() time.Time
}

func New(
	repo Repository,
	store ObjectStore,
	tx Transaction,
	reports ReportVisibilityResolver,
	now func() time.Time,
) *Service {
	return &Service{repo: repo, store: store, tx: tx, reports: reports, now: now}
}

func (s *Service) StageReportImage(
	ctx context.Context,
	actor identity.User,
	fileName string,
	raw []byte,
) (domain.ReportImage, error) {
	if slices.Contains(actor.Roles, identity.Administrator) {
		return domain.ReportImage{}, ErrAdminOperational
	}
	return s.stageImage(ctx, actor.ID, fileName, raw, "reports", s.repo.Insert)
}

func (s *Service) stageImage(ctx context.Context, actorID, fileName string, raw []byte, prefix string,
	insert func(context.Context, domain.ReportImage) error) (domain.ReportImage, error) {
	if s.store == nil {
		return domain.ReportImage{}, ErrStorageUnavailable
	}
	data, contentType, err := domain.Sanitize(raw)
	if err != nil {
		return domain.ReportImage{}, err
	}
	return s.storeStagedImage(ctx, actorID, fileName, prefix, contentType, data, insert)
}

func (s *Service) storeStagedImage(ctx context.Context, actorID, fileName, prefix, contentType string, data []byte,
	insert func(context.Context, domain.ReportImage) error) (domain.ReportImage, error) {
	if s.store == nil {
		return domain.ReportImage{}, ErrStorageUnavailable
	}
	if err := ctx.Err(); err != nil {
		return domain.ReportImage{}, err
	}
	img := s.newStagedImage(actorID, fileName, prefix, contentType, len(data))
	key := img.StorageKey
	if err := s.store.Put(ctx, key, contentType, data); err != nil {
		return domain.ReportImage{}, fmt.Errorf("%w: %w", ErrStorageUnavailable, err)
	}
	if err := insert(ctx, img); err != nil {
		cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		if cleanupErr := s.store.Delete(cleanupCtx, key); cleanupErr != nil {
			slog.Error("delete image after failed staged insert", "error", apperror.Diagnostic(cleanupErr))
		}
		return domain.ReportImage{}, fmt.Errorf("insert staged image: %w", err)
	}
	return img, nil
}

func (s *Service) newStagedImage(actorID, fileName, prefix, contentType string, size int) domain.ReportImage {
	now := s.now().UTC()
	expiry := now.Add(domain.StageLifetime)
	id := uuid.NewString()
	key := fmt.Sprintf("%s/%s/%s%s", prefix, now.Format("2006/01"), id, domain.Extension(contentType))
	return domain.ReportImage{
		ID:           id,
		UploadedBy:   actorID,
		StorageKey:   key,
		FileName:     domain.SanitizeFileName(fileName, contentType),
		MIMEType:     contentType,
		SizeBytes:    size,
		EXIFStripped: true,
		ExpiresAt:    &expiry,
		CreatedAt:    now,
	}
}

type ImageContent struct {
	Data     []byte
	MIMEType string
	FileName string
	IsPublic bool
}

func (s *Service) GetReportImage(ctx context.Context, viewer *identity.User, id string) (ImageContent, error) {
	if viewer == nil || !viewer.IsActive {
		return ImageContent{}, domain.ErrUnauthenticated
	}
	img, err := s.repo.ByID(ctx, id)
	if err != nil {
		return ImageContent{}, err
	}
	var visibility domain.Visibility
	if img.ReportID == nil {
		if img.ExpiresAt == nil || !img.ExpiresAt.After(s.now()) {
			return ImageContent{}, domain.ErrNotFound
		}
	} else {
		if s.reports == nil {
			return ImageContent{}, domain.ErrNotFound
		}
		visibility, err = s.reports.ResolveReportVisibility(ctx, *img.ReportID)
		if err != nil {
			return ImageContent{}, err
		}
	}
	if !domain.CanRead(img, visibility, viewer) {
		return ImageContent{}, domain.ErrNotFound
	}
	return s.readImage(ctx, img, img.ReportID != nil && visibility.Status == domain.Confirmed)
}

func (s *Service) readImage(ctx context.Context, img domain.ReportImage, isPublic bool) (ImageContent, error) {
	if s.store == nil {
		return ImageContent{}, ErrStorageUnavailable
	}
	data, err := s.store.Get(ctx, img.StorageKey)
	switch {
	case errors.Is(err, ErrObjectNotFound):
		return ImageContent{}, domain.ErrNotFound
	case err != nil:
		return ImageContent{}, fmt.Errorf("%w: %w", ErrStorageUnavailable, err)
	}
	fileName := img.FileName
	if isPublic {
		fileName = img.ID + domain.Extension(img.MIMEType)
	}
	return ImageContent{Data: data, MIMEType: img.MIMEType, FileName: fileName, IsPublic: isPublic}, nil
}

// BindToReport replaces the ordered image list. The caller must lock its parent Report
// in the outer transaction and delete returned objects only after that transaction commits.
func (s *Service) BindToReport(ctx context.Context, actorID, reportID string, imageIDs []string) ([]string, error) {
	normalized, requested, err := normalizeReportImages(imageIDs)
	if err != nil {
		return nil, err
	}
	detached := []string{}
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		images, err := s.repo.LockForBinding(ctx, reportID, normalized)
		if err != nil {
			return err
		}
		detachIDs, keys, err := attachmentsToReplace(images, actorID, reportID, requested, s.now())
		if err != nil {
			return err
		}
		detached = keys
		return s.replaceReportAttachments(ctx, reportID, detachIDs, normalized)
	})
	if err != nil {
		return nil, err
	}
	return detached, nil
}

func (s *Service) replaceReportAttachments(ctx context.Context, reportID string, detachIDs, normalized []string) error {
	if len(detachIDs) > 0 {
		if err := s.repo.DeleteAttachments(ctx, reportID, detachIDs); err != nil {
			return err
		}
	}
	for i, id := range normalized {
		if err := s.repo.Bind(ctx, reportID, id, i); err != nil {
			return err
		}
	}
	return nil
}

func normalizeReportImages(imageIDs []string) ([]string, map[string]struct{}, error) {
	if len(imageIDs) > domain.MaxImages {
		return nil, nil, domain.ErrInvalidBinding
	}
	requested := make(map[string]struct{}, len(imageIDs))
	normalized := make([]string, 0, len(imageIDs))
	for _, id := range imageIDs {
		u, err := uuid.Parse(id)
		if err != nil || u == uuid.Nil {
			return nil, nil, domain.ErrInvalidBinding
		}
		id = u.String()
		if _, exists := requested[id]; exists {
			return nil, nil, domain.ErrInvalidBinding
		}
		requested[id] = struct{}{}
		normalized = append(normalized, id)
	}
	return normalized, requested, nil
}

func attachmentsToReplace(images []domain.ReportImage, actorID, reportID string, requested map[string]struct{}, now time.Time) ([]string, []string, error) {
	detached := []string{}
	detachIDs := []string{}
	matched := 0
	for _, img := range images {
		if img.UploadedBy != actorID {
			return nil, nil, domain.ErrForbidden
		}
		if _, wanted := requested[img.ID]; !wanted {
			detachIDs = append(detachIDs, img.ID)
			detached = append(detached, img.StorageKey)
			continue
		}
		matched++
		if img.ReportID != nil {
			if *img.ReportID != reportID {
				return nil, nil, domain.ErrForbidden
			}
		} else if img.ExpiresAt == nil || !img.ExpiresAt.After(now) {
			return nil, nil, domain.ErrNotFound
		}
	}
	if matched != len(requested) {
		return nil, nil, domain.ErrNotFound
	}
	return detachIDs, detached, nil
}

func (s *Service) PurgeExpiredStagedImages(ctx context.Context) (int, error) {
	return s.purgeExpired(ctx, s.repo.DeleteExpired)
}

func (s *Service) purgeExpired(ctx context.Context, deleteExpired func(context.Context, time.Time, int) ([]string, error)) (int, error) {
	if s.store == nil {
		return 0, nil
	}
	const batchSize = 50
	total := 0
	cutoff := s.now()
	for {
		count := 0
		err := s.tx.WithTx(ctx, func(ctx context.Context) error {
			keys, err := deleteExpired(ctx, cutoff, batchSize)
			if err != nil {
				return err
			}
			if err := s.deleteExpiredObjects(ctx, keys); err != nil {
				return err
			}
			count = len(keys)
			return nil
		})
		if err != nil {
			return total, err
		}
		total += count
		if count < batchSize {
			return total, nil
		}
	}
}

type Attachment struct {
	ID, ReportID, FileName, MIMEType, PreviewURL string
	SizeBytes, SortOrder                         int
}

func PreviewURL(id string) string { return "/api/v1/media/report-images/" + id }

func (s *Service) ListByReportIDs(ctx context.Context, reportIDs []string) ([]Attachment, error) {
	rows, err := s.repo.ListByReportIDs(ctx, reportIDs)
	if err != nil {
		return nil, err
	}
	result := make([]Attachment, 0, len(rows))
	for _, img := range rows {
		result = append(result, Attachment{ID: img.ID, ReportID: *img.ReportID, FileName: img.FileName,
			MIMEType: img.MIMEType, PreviewURL: PreviewURL(img.ID), SizeBytes: img.SizeBytes, SortOrder: img.SortOrder})
	}
	return result, nil
}

// CloneReportImages runs in the caller's transaction. Its returned keys must
// be deleted after rollback, including when a Put may have written before failing.
func (s *Service) CloneReportImages(ctx context.Context, sourceID, draftID, actorID string) ([]string, error) {
	rows, err := s.repo.ListByReportIDs(ctx, []string{sourceID})
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	if s.store == nil {
		return nil, ErrStorageUnavailable
	}

	now := s.now().UTC()
	keys := make([]string, 0, len(rows))
	for _, source := range rows {
		if !source.EXIFStripped {
			return keys, fmt.Errorf("source report image %s is not EXIF-stripped", source.ID)
		}
		data, err := s.store.Get(ctx, source.StorageKey)
		if errors.Is(err, ErrObjectNotFound) {
			return keys, fmt.Errorf("read source report image %s: %w", source.ID, err)
		}
		if err != nil {
			return keys, fmt.Errorf("read source report image: %w: %w", ErrStorageUnavailable, err)
		}
		id := uuid.NewString()
		key := fmt.Sprintf("reports/%s/%s%s", now.Format("2006/01"), id, domain.Extension(source.MIMEType))
		keys = append(keys, key)
		if err := s.store.Put(ctx, key, source.MIMEType, data); err != nil {
			return keys, fmt.Errorf("write cloned report image: %w: %w", ErrStorageUnavailable, err)
		}
		clone := domain.ReportImage{
			ID: id, ReportID: &draftID, UploadedBy: actorID, StorageKey: key,
			FileName: source.FileName, MIMEType: source.MIMEType, SizeBytes: source.SizeBytes,
			SortOrder: source.SortOrder, EXIFStripped: true, CreatedAt: now,
		}
		if err := s.repo.Insert(ctx, clone); err != nil {
			return keys, fmt.Errorf("insert cloned report image: %w", err)
		}
	}
	return keys, nil
}

func (s *Service) StorageKeysByReportIDs(ctx context.Context, reportIDs []string) ([]string, error) {
	rows, err := s.repo.ListByReportIDs(ctx, reportIDs)
	if err != nil {
		return nil, err
	}
	keys := make([]string, 0, len(rows))
	for _, img := range rows {
		keys = append(keys, img.StorageKey)
	}
	return keys, nil
}

type RawImage struct {
	MIMEType string
	Data     []byte
}

// ReadByReportID loads sanitized report image bytes up to maxTotalBytes (best-effort for AI triage).
func (s *Service) ReadByReportID(ctx context.Context, reportID string, maxTotalBytes int) ([]RawImage, error) {
	if s.store == nil {
		return nil, nil
	}
	rows, err := s.repo.ListByReportIDs(ctx, []string{reportID})
	if err != nil {
		return nil, err
	}
	images := make([]RawImage, 0, len(rows))
	total := 0
	for _, img := range rows {
		if maxTotalBytes > 0 && img.SizeBytes > 0 && total+img.SizeBytes > maxTotalBytes {
			continue
		}
		data, err := s.store.Get(ctx, img.StorageKey)
		if err != nil {
			slog.Warn("skip unreadable report image for AI triage", "image_id", img.ID, "error", apperror.Diagnostic(err))
			continue
		}
		if maxTotalBytes > 0 && total+len(data) > maxTotalBytes {
			continue
		}
		total += len(data)
		images = append(images, RawImage{MIMEType: img.MIMEType, Data: data})
	}
	return images, nil
}

// DeleteObjects is best-effort cleanup and must be called outside the SQL transaction.
func (s *Service) DeleteObjects(ctx context.Context, keys []string) {
	if len(keys) == 0 {
		return
	}
	if s.store == nil {
		slog.Error("cannot clean up report objects without storage", "count", len(keys))
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	for _, key := range keys {
		if err := s.store.Delete(ctx, key); err != nil && !errors.Is(err, ErrObjectNotFound) {
			slog.Error("delete detached report object", "storage_key", key, "error", apperror.Diagnostic(err))
		}
	}
}

func (s *Service) deleteExpiredObjects(ctx context.Context, keys []string) error {
	for _, key := range keys {
		if err := s.store.Delete(ctx, key); err != nil {
			return fmt.Errorf("delete expired staged object: %w", err)
		}
	}
	return nil
}
