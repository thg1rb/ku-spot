package application_test

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
)

type imageRepository struct {
	application.Repository
	image domain.ReportImage
	err   error
}

func (r *imageRepository) Insert(_ context.Context, img domain.ReportImage) error {
	r.image = img
	return r.err
}

func (r *imageRepository) ByID(context.Context, string) (domain.ReportImage, error) {
	return r.image, r.err
}

type visibilityResolver func(context.Context, string) (domain.Visibility, error)

func (r visibilityResolver) ResolveReportVisibility(ctx context.Context, id string) (domain.Visibility, error) {
	return r(ctx, id)
}

func TestStagedInsertFailureCompensatesObject(t *testing.T) {
	dbErr := errors.New("insert failed")
	objects := storage.NewMemory()
	repo := &imageRepository{err: dbErr}
	service := application.New(repo, objects, nil, nil, time.Now)
	var original bytes.Buffer
	if err := png.Encode(&original, image.NewGray(image.Rect(0, 0, 3, 3))); err != nil {
		t.Fatal(err)
	}
	owner := identity.User{ID: "uploader", IsActive: true}
	if _, err := service.StageReportImage(t.Context(), owner, "image.png", original.Bytes()); !errors.Is(err, dbErr) {
		t.Fatalf("stage: %v", err)
	}
	if repo.image.StorageKey == "" {
		t.Fatal("object key was never generated")
	}
	if _, err := objects.Get(t.Context(), repo.image.StorageKey); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("object survived failed insert: %v", err)
	}
	owner.Roles = []identity.Role{identity.Administrator}
	if _, err := service.StageReportImage(t.Context(), owner, "image.png", original.Bytes()); !errors.Is(err, application.ErrAdminOperational) {
		t.Fatalf("admin staged an image: %v", err)
	}
}

func TestAttachedPublicPreviewUsesGeneratedFilename(t *testing.T) {
	ctx := t.Context()
	objects := storage.NewMemory()
	id := "report"
	img := domain.ReportImage{
		ID: "image-id", ReportID: &id, FileName: "private-uploader-name.png",
		MIMEType: domain.MIMEPNG, StorageKey: "reports/image-id.png",
	}
	data := []byte{0x89, 'P', 'N', 'G'}
	if err := objects.Put(ctx, img.StorageKey, img.MIMEType, data); err != nil {
		t.Fatal(err)
	}
	for _, status := range []domain.ReportStatus{domain.Draft, domain.Confirmed} {
		resolver := visibilityResolver(func(_ context.Context, id string) (domain.Visibility, error) {
			if id != "report" {
				t.Errorf("unexpected report ID %q", id)
			}
			return domain.Visibility{OwnerID: "owner", Status: status}, nil
		})
		service := application.New(&imageRepository{image: img}, objects, nil, resolver, time.Now)
		for _, denied := range []*identity.User{nil, {ID: "inactive", IsActive: false}} {
			if _, err := service.GetReportImage(ctx, denied, img.ID); !errors.Is(err, domain.ErrUnauthenticated) {
				t.Fatalf("unauthenticated %s read (%+v): %v", status, denied, err)
			}
		}
		got, err := service.GetReportImage(ctx, &identity.User{ID: "reader", IsActive: true}, img.ID)
		if status == domain.Draft {
			if !errors.Is(err, domain.ErrNotFound) {
				t.Fatalf("unrelated Draft read: %v", err)
			}
			continue
		}
		if err != nil || !got.IsPublic || got.FileName != "image-id.png" || !bytes.Equal(got.Data, data) {
			t.Fatalf("public image: %+v %v", got, err)
		}
	}
}

type cloneRepository struct {
	application.Repository
	sources []domain.ReportImage
}

func (r cloneRepository) ListByReportIDs(context.Context, []string) ([]domain.ReportImage, error) {
	return r.sources, nil
}

func TestCloneReportImagesRefusesUnsafeOrMissingBytes(t *testing.T) {
	data := []byte{0x89, 'P', 'N', 'G'}
	for _, tc := range []struct {
		name            string
		stripped        bool
		objectExists    bool
		storeConfigured bool
		want            error
	}{
		{"missing storage", true, true, false, application.ErrStorageUnavailable},
		{"missing object", true, false, true, application.ErrObjectNotFound},
		{"unstripped source", false, true, true, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			source := domain.ReportImage{
				ID: "source-image", StorageKey: "reports/source.png",
				MIMEType: domain.MIMEPNG, SizeBytes: len(data), EXIFStripped: tc.stripped,
			}
			var objects application.ObjectStore
			if tc.storeConfigured {
				objects = storage.NewMemory()
				if tc.objectExists {
					if err := objects.Put(ctx, source.StorageKey, source.MIMEType, data); err != nil {
						t.Fatal(err)
					}
				}
			}
			repo := cloneRepository{sources: []domain.ReportImage{source}}
			svc := application.New(repo, objects, nil, nil, time.Now)
			keys, err := svc.CloneReportImages(ctx, "source", "draft", "reporter")
			if len(keys) != 0 || err == nil || tc.want != nil && !errors.Is(err, tc.want) {
				t.Fatalf("clone returned %v, %v", keys, err)
			}
		})
	}
}

type activityRepository struct {
	application.ActivityRepository
	image application.ActivityImage
	err   error
}

func (r *activityRepository) ActivityByID(context.Context, string) (application.ActivityImage, error) {
	return r.image, r.err
}

func TestGetActivityImageAuthAndVisibility(t *testing.T) {
	ctx := t.Context()
	now := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	objects := storage.NewMemory()
	data := []byte{0x89, 'P', 'N', 'G'}
	const storageKey = "activities/act-img.png"
	if err := objects.Put(ctx, storageKey, domain.MIMEPNG, data); err != nil {
		t.Fatal(err)
	}
	future := now.Add(time.Hour)
	past := now.Add(-time.Minute)
	eventID := "event-1"
	uploader := &identity.User{ID: "uploader", IsActive: true}
	other := &identity.User{ID: "other", IsActive: true}
	inactive := &identity.User{ID: "inactive", IsActive: false}

	staged := application.ActivityImage{
		ReportImage: domain.ReportImage{
			ID: "act-img", UploadedBy: uploader.ID, FileName: "evidence.png",
			MIMEType: domain.MIMEPNG, StorageKey: storageKey, ExpiresAt: &future,
		},
	}
	expired := staged
	expired.ExpiresAt = &past
	bound := staged
	bound.ExpiresAt = nil
	bound.ActivityEventID = &eventID

	for _, tc := range []struct {
		name  string
		image application.ActivityImage
	}{
		{"staged", staged},
		{"bound", bound},
	} {
		svc := application.NewActivity(&activityRepository{image: tc.image}, objects, nil, func() time.Time { return now })
		for _, denied := range []*identity.User{nil, inactive} {
			if _, err := svc.GetActivityImage(ctx, denied, tc.image.ID); !errors.Is(err, domain.ErrUnauthenticated) {
				t.Fatalf("%s unauthenticated read (%+v): got %v, want ErrUnauthenticated", tc.name, denied, err)
			}
		}
	}

	stagedSvc := application.NewActivity(&activityRepository{image: staged}, objects, nil, func() time.Time { return now })
	if _, err := stagedSvc.GetActivityImage(ctx, other, staged.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("staged non-uploader read: got %v, want ErrNotFound", err)
	}
	if got, err := stagedSvc.GetActivityImage(ctx, uploader, staged.ID); err != nil || got.IsPublic || got.FileName != "evidence.png" || !bytes.Equal(got.Data, data) {
		t.Fatalf("staged uploader read: %+v %v", got, err)
	}

	expiredSvc := application.NewActivity(&activityRepository{image: expired}, objects, nil, func() time.Time { return now })
	if _, err := expiredSvc.GetActivityImage(ctx, uploader, expired.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expired staged read: got %v, want ErrNotFound", err)
	}

	boundSvc := application.NewActivity(&activityRepository{image: bound}, objects, nil, func() time.Time { return now })
	if got, err := boundSvc.GetActivityImage(ctx, other, bound.ID); err != nil || !got.IsPublic || got.FileName != "act-img.png" || !bytes.Equal(got.Data, data) {
		t.Fatalf("bound campus read: %+v %v", got, err)
	}
}
