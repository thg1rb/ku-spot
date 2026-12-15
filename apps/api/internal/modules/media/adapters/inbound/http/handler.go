package http

import (
	"context"
	"errors"
	"io"
	"mime"
	"strings"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	identityHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	thread "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const Path = "/media/report-images"
const ThreadUploadPath = "/tickets/:ticketId/thread/images"
const ThreadMediaPath = "/media/thread-images/:imageId"
const ActivityPath = "/media/activity-images"

var (
	threadTooLarge = apperror.New(400, "MEDIA_TOO_LARGE", "The image exceeds 5 MiB.")
	tooLarge       = apperror.New(400, "MEDIA_TOO_LARGE", "The image exceeds 10 MiB.")
	invalidFormat  = apperror.New(400, "INVALID_MEDIA_FORMAT", "Use a valid PNG or JPEG within the image dimension limits.")
	unsupported    = apperror.New(415, "UNSUPPORTED_MEDIA_TYPE", "Use Content-Type multipart/form-data.")
)

func Register(router fiber.Router, service *application.Service, auth *identityHTTP.Handler) {
	router.Post(Path, auth.CheckWriteOrigin, auth.OptionalAuth, identityHTTP.RequireAuth,
		identityHTTP.RejectAdminOperational, stage(service.StageReportImage, application.PreviewURL, domain.MaxImageBytes, tooLarge))
	router.Get(Path+"/:imageId", auth.OptionalAuth, identityHTTP.RequireAuth, get(service.GetReportImage))
}

func RegisterActivity(router fiber.Router, service *application.ActivityService, auth *identityHTTP.Handler) {
	router.Post(ActivityPath, auth.CheckWriteOrigin, auth.OptionalAuth, identityHTTP.RequireAuth,
		identityHTTP.RejectAdminOperational, identityHTTP.RequireDepartmentStaff,
		stage(service.StageActivityImage, application.ActivityPreviewURL, domain.MaxImageBytes, tooLarge))
	router.Get(ActivityPath+"/:imageId", auth.OptionalAuth, identityHTTP.RequireAuth, get(service.GetActivityImage))
}

func RegisterThread(router fiber.Router, service *application.ThreadImageService, auth *identityHTTP.Handler) {
	router.Post(ThreadUploadPath, auth.CheckWriteOrigin, auth.OptionalThreadAuth, identityHTTP.RequireAuth, func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil || len(c.Params("ticketId")) != 36 {
			return apperror.Invalid
		}
		return stage(func(ctx context.Context, actor identity.User, name string, data []byte) (domain.ReportImage, error) {
			return service.StageThreadImage(ctx, actor, id.String(), name, data)
		}, application.ThreadPreviewURL, domain.MaxThreadImageBytes, threadTooLarge)(c)
	})
	router.Get(ThreadMediaPath, func(c fiber.Ctx) error {
		c.Set("Cache-Control", "private, no-store")
		c.Set("X-Content-Type-Options", "nosniff")
		err := auth.OptionalThreadAuth(c)
		var appError *apperror.Error
		if errors.As(err, &appError) && appError.Code == "THREAD_ACCESS_DENIED" {
			return apperror.NotFound
		}
		return err
	}, get(service.GetThreadImage))
}

func stage(save func(context.Context, identity.User, string, []byte) (domain.ReportImage, error), previewURL func(string) string, maxBytes int, sizeError error) fiber.Handler {
	return func(c fiber.Ctx) error {
		if err := validateMultipartUpload(c); err != nil {
			return err
		}
		form, err := c.MultipartForm()
		if err != nil || len(form.File) != 1 || len(form.File["file"]) != 1 || len(form.Value) != 0 {
			return apperror.Invalid
		}
		file := form.File["file"][0]
		if file.Size > int64(maxBytes) {
			return sizeError
		}
		opened, err := file.Open()
		if err != nil {
			return err
		}
		defer func() { _ = opened.Close() }()
		raw, err := io.ReadAll(io.LimitReader(opened, int64(maxBytes)+1))
		if err != nil {
			return err
		}
		actor, _ := identityHTTP.Actor(c)
		img, err := save(c.Context(), actor, file.Filename, raw)
		if err != nil {
			return mapError(err)
		}
		return c.Status(201).JSON(fiber.Map{
			"imageId": img.ID, "fileName": img.FileName, "mimeType": img.MIMEType,
			"sizeBytes": img.SizeBytes, "previewUrl": previewURL(img.ID), "expiresAt": img.ExpiresAt,
		})
	}
}

func validateMultipartUpload(c fiber.Ctx) error {
	contentType := c.Get("Content-Type")
	if value, _, _ := strings.Cut(contentType, ";"); !strings.EqualFold(strings.TrimSpace(value), "multipart/form-data") {
		return unsupported
	}
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil || params["boundary"] == "" {
		return apperror.Invalid
	}
	if encoding := c.Get("Content-Encoding"); encoding != "" && !strings.EqualFold(encoding, "identity") {
		return unsupported
	}
	return nil
}

func get(read func(context.Context, *identity.User, string) (application.ImageContent, error)) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("imageId"))
		if err != nil || len(c.Params("imageId")) != 36 {
			return apperror.Invalid
		}
		var viewer *identity.User
		if actor, ok := identityHTTP.Actor(c); ok {
			viewer = &actor
		}
		img, err := read(c.Context(), viewer, id.String())
		if err != nil {
			return mapError(err)
		}
		c.Set("Cache-Control", "private, no-store")
		c.Set("Content-Type", img.MIMEType)
		c.Set("X-Content-Type-Options", "nosniff")
		c.Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": img.FileName}))
		return c.Send(img.Data)
	}
}

func mapError(err error) error {
	switch {
	case errors.Is(err, domain.ErrThreadMediaTooLarge):
		return threadTooLarge
	case errors.Is(err, thread.ErrDenied):
		return apperror.New(403, "THREAD_ACCESS_DENIED", "You do not have access to this thread.")
	case errors.Is(err, thread.ErrReadOnly):
		return apperror.New(409, "THREAD_READ_ONLY", "The thread is read-only.")
	case errors.Is(err, ticket.ErrNotFound):
		return apperror.NotFound
	case errors.Is(err, domain.ErrMediaTooLarge):
		return tooLarge
	case errors.Is(err, domain.ErrInvalidMediaFormat), errors.Is(err, domain.ErrImageCorrupt),
		errors.Is(err, domain.ErrImageDimensionsExceeded):
		return invalidFormat
	case errors.Is(err, domain.ErrUnauthenticated):
		return apperror.Unauthenticated
	case errors.Is(err, domain.ErrNotFound), errors.Is(err, domain.ErrForbidden):
		return apperror.NotFound
	case errors.Is(err, application.ErrAdminOperational):
		return identityHTTP.AdminNonOperational
	case errors.Is(err, application.ErrStorageUnavailable):
		return errors.Join(apperror.Unavailable, err)
	default:
		return err
	}
}
