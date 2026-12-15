package http

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

func TestMapErrorAuthAndNotFoundParity(t *testing.T) {
	for _, tc := range []struct {
		name       string
		err        error
		wantStatus int
		wantCode   string
	}{
		{"unauthenticated", domain.ErrUnauthenticated, http.StatusUnauthorized, "UNAUTHENTICATED"},
		{"not found", domain.ErrNotFound, http.StatusNotFound, "NOT_FOUND"},
		{"forbidden", domain.ErrForbidden, http.StatusNotFound, "NOT_FOUND"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mapped := mapError(tc.err)
			var appErr *apperror.Error
			if !errors.As(mapped, &appErr) {
				t.Fatalf("mapError(%v) = %T, want *apperror.Error", tc.err, mapped)
			}
			if appErr.Status != tc.wantStatus || appErr.Code != tc.wantCode {
				t.Fatalf("mapError(%v) = (%d, %s), want (%d, %s)", tc.err, appErr.Status, appErr.Code, tc.wantStatus, tc.wantCode)
			}
		})
	}
}

func TestGetHandlerDefenseInDepthErrors(t *testing.T) {
	for _, tc := range []struct {
		name       string
		serviceErr error
		wantStatus int
		wantCode   string
	}{
		{"unauthenticated", domain.ErrUnauthenticated, http.StatusUnauthorized, "UNAUTHENTICATED"},
		{"not found", domain.ErrNotFound, http.StatusNotFound, "NOT_FOUND"},
		{"forbidden", domain.ErrForbidden, http.StatusNotFound, "NOT_FOUND"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := platform.NewServer(nil, nil)
			app.Group("/api/v1").Get("/media/:imageId", get(func(context.Context, *identity.User, string) (application.ImageContent, error) {
				return application.ImageContent{}, tc.serviceErr
			}))
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v1/media/"+uuid.NewString(), nil)
			res, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = res.Body.Close() }()
			body, err := io.ReadAll(res.Body)
			if err != nil {
				t.Fatal(err)
			}
			if res.StatusCode != tc.wantStatus || !strings.Contains(string(body), tc.wantCode) {
				t.Fatalf("status=%d body=%s, want status=%d code=%s", res.StatusCode, body, tc.wantStatus, tc.wantCode)
			}
		})
	}
}
