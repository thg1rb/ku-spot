package application

import (
	"context"
	"slices"
	"time"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type ActivityImage struct {
	domain.ReportImage
	ActivityEventID *string
}

type PublicEvidenceImage struct {
	ID         string `json:"id"`
	FileName   string `json:"fileName"`
	MIMEType   string `json:"mimeType"`
	SizeBytes  int    `json:"sizeBytes"`
	SortOrder  int    `json:"sortOrder"`
	PreviewURL string `json:"previewUrl"`
}

type ActivityRepository interface {
	InsertActivity(context.Context, domain.ReportImage) error
	ActivityByID(context.Context, string) (ActivityImage, error)
	LockActivityImages(context.Context, []string) ([]ActivityImage, error)
	BindActivity(context.Context, string, string, int) error
	DeleteExpiredActivity(context.Context, time.Time, int) ([]string, error)
}

type ActivityService struct {
	media *Service
	repo  ActivityRepository
}

func NewActivity(repo ActivityRepository, store ObjectStore, tx Transaction, now func() time.Time) *ActivityService {
	return &ActivityService{media: New(nil, store, tx, nil, now), repo: repo}
}

func ActivityPreviewURL(id string) string { return "/api/v1/media/activity-images/" + id }

func (s *ActivityService) StageActivityImage(ctx context.Context, actor identity.User, name string, data []byte) (domain.ReportImage, error) {
	if !actor.IsActive || actor.ID == "" {
		return domain.ReportImage{}, apperror.Unauthenticated
	}
	if slices.Contains(actor.Roles, identity.Administrator) {
		return domain.ReportImage{}, ErrAdminOperational
	}
	if !slices.Contains(actor.Roles, identity.Staff) || actor.DepartmentID == nil {
		return domain.ReportImage{}, domain.ErrForbidden
	}
	return s.media.stageImage(ctx, actor.ID, name, data, "activities", s.repo.InsertActivity)
}

func (s *ActivityService) GetActivityImage(ctx context.Context, viewer *identity.User, id string) (ImageContent, error) {
	if viewer == nil || !viewer.IsActive {
		return ImageContent{}, domain.ErrNotFound
	}
	image, err := s.repo.ActivityByID(ctx, id)
	if err != nil {
		return ImageContent{}, err
	}
	if image.ActivityEventID == nil {
		if image.ExpiresAt == nil || !image.ExpiresAt.After(s.media.now()) {
			return ImageContent{}, domain.ErrNotFound
		}
		if viewer.ID != image.UploadedBy {
			return ImageContent{}, domain.ErrNotFound
		}
	}
	return s.media.readImage(ctx, image.ReportImage, image.ActivityEventID != nil)
}

// ReadBoundActivityImage opens publicly bound evidence for internal consumers.
func (s *ActivityService) ReadBoundActivityImage(ctx context.Context, id string) (ImageContent, error) {
	image, err := s.repo.ActivityByID(ctx, id)
	if err != nil {
		return ImageContent{}, err
	}
	if image.ActivityEventID == nil {
		return ImageContent{}, domain.ErrNotFound
	}
	return s.media.readImage(ctx, image.ReportImage, true)
}

// BindToActivity participates in the caller's transaction.
func (s *ActivityService) BindToActivity(ctx context.Context, actorID, activityID string, ids []string) ([]PublicEvidenceImage, error) {
	result := make([]PublicEvidenceImage, 0, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	if len(ids) > domain.MaxImages {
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
	rows, err := s.repo.LockActivityImages(ctx, ordered)
	if err != nil {
		return nil, err
	}
	images := make(map[string]ActivityImage, len(rows))
	now := s.media.now()
	for _, img := range rows {
		if img.UploadedBy != actorID || img.ActivityEventID != nil || img.ExpiresAt == nil || !img.ExpiresAt.After(now) {
			return nil, domain.ErrInvalidBinding
		}
		images[img.ID] = img
	}
	if len(images) != len(ordered) {
		return nil, domain.ErrInvalidBinding
	}
	for order, id := range ordered {
		img := images[id]
		if err := s.repo.BindActivity(ctx, activityID, id, order); err != nil {
			return nil, err
		}
		result = append(result, PublicEvidenceImage{ID: id, MIMEType: img.MIMEType, SizeBytes: img.SizeBytes,
			FileName: id + domain.Extension(img.MIMEType), SortOrder: order, PreviewURL: ActivityPreviewURL(id)})
	}
	return result, nil
}

func (s *ActivityService) PurgeExpiredActivityImages(ctx context.Context) (int, error) {
	return s.media.purgeExpired(ctx, s.repo.DeleteExpiredActivity)
}
