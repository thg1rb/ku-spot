package bootstrap

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/thg1rb/ku-spot/apps/api/internal/config"
)

func TestNewRejectsInvalidDatabaseURL(t *testing.T) {
	app, err := New(t.Context(), config.Config{DatabaseURL: "://invalid"})
	if err == nil || app != nil {
		t.Fatalf("New result = %v, %v; want startup error", app, err)
	}
}

func TestApplicationReadinessTracksGatewayPostgres(t *testing.T) {
	_, dsn := testDatabaseWithURL(t)
	var status atomic.Int32
	status.Store(http.StatusOK)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(int(status.Load()))
	}))
	defer gateway.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	app, err := New(ctx, config.Config{
		DatabaseURL: dsn, AIBaseURL: gateway.URL, SwaggerEnabled: true, GeocoderEnabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := app.Database.Close(); err != nil {
			t.Error(err)
		}
	})
	send(t, app.Server, "GET", "/readyz", "").want(t, 200, `"ai":"ok"`)
	status.Store(http.StatusServiceUnavailable)
	send(t, app.Server, "GET", "/readyz", "").want(t, 503, `"ai":"unavailable"`)
	send(t, app.Server, "GET", "/healthz", "").want(t, 200, `"status":"ok"`)
	status.Store(http.StatusOK)
	send(t, app.Server, "GET", "/readyz", "").want(t, 200, `"ai":"ok"`)
	app.maintenance.run(ctx)
	cancel()
	app.RunMaintenance(ctx)
	if err := app.Drain(t.Context()); err != nil {
		t.Fatal(err)
	}
}
