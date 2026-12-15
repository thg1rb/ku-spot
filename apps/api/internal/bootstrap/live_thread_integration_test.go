package bootstrap

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	identityHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadMemory "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/memory"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

func liveListener(t *testing.T, app *fiber.App, closeHub func()) string {
	t.Helper()
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- app.Listener(listener, fiber.ListenConfig{DisableStartupMessage: true}) }()
	t.Cleanup(func() {
		closeHub()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := app.ShutdownWithContext(ctx); err != nil {
			t.Error(err)
		}
		select {
		case err := <-done:
			if err != nil {
				t.Error(err)
			}
		case <-ctx.Done():
			t.Error(ctx.Err())
		}
	})
	return "http://" + listener.Addr().String()
}

func openLive(ctx context.Context, t *testing.T, address string, cookie *http.Cookie, lastID string) *bufio.Reader {
	t.Helper()
	client := http.Client{Timeout: 8 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(cookie)
	req.Header.Set("Last-Event-ID", lastID)
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = res.Body.Close() })
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "text/event-stream; charset=utf-8" ||
		res.Header.Get("X-Accel-Buffering") != "no" || res.Header.Get("Cache-Control") != "no-cache, no-transform" {
		t.Fatalf("unexpected stream response: %d (%v)", res.StatusCode, res.Header)
	}
	return bufio.NewReader(res.Body)
}

func liveFrame(t *testing.T, r *bufio.Reader) string {
	t.Helper()
	for {
		var frame strings.Builder
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				t.Fatal(err)
			}
			if line == "\n" {
				break
			}
			frame.WriteString(line)
		}
		if strings.HasPrefix(frame.String(), ":") {
			continue
		}
		return frame.String()
	}
}

func requireClosedStream(t *testing.T, r *bufio.Reader) {
	t.Helper()
	if extra, err := r.ReadByte(); !errors.Is(err, io.EOF) {
		t.Fatalf("stream did not end cleanly: %q %v", extra, err)
	}
}

func testLiveAdmission(t *testing.T, app *fiber.App, thread string, cookies map[string]*http.Cookie) {
	t.Helper()
	path := thread + "/events"
	send(t, app, "GET", path, "").want(t, 401, "UNAUTHENTICATED")
	for _, user := range []string{"admin", "outsider", "affected", "inactive", "reviewer"} {
		send(t, app, "GET", path, "", cookies[user]).want(t, 403, "THREAD_ACCESS_DENIED")
	}
	send(t, app, "GET", path, "", cookies["staff"]).want(t, 409, "THREAD_READ_ONLY")
	send(t, app, "GET", path+"?afterId=bad", "", cookies["staff"]).want(t, 400, "INVALID_REQUEST")
	send(t, app, "GET", "/api/v1/tickets/"+uuid.NewString()+"/thread/events", "", cookies["staff"]).want(t, 404, "NOT_FOUND")
}

func testLiveLimit(t *testing.T, app *fiber.App, address, thread, afterID string, cookie *http.Cookie) {
	t.Helper()
	for range 4 {
		openLive(t.Context(), t, address+thread+"/events", cookie, afterID)
	}
	send(t, app, "GET", thread+"/events", "", cookie).want(t, 429, "RATE_LIMITED")
}

func reviewLiveListener(t *testing.T, app *fiber.App, auth *identityHTTP.Handler, service *review.Service, db *database.Connection) string {
	t.Helper()
	hub := threadMemory.NewHub()
	service.SetThreadPublisher(hub.Publish)
	repo := threadsDB.Repository{Repository: ticketDB.New(db), Connection: db}
	reader := threads.LiveReader{Thread: threads.Service{Store: repo}, Cursors: repo}
	threadsHTTP.RegisterEvents(app.Group("/api/v1"), reader, hub, auth)
	return liveListener(t, app, hub.Close)
}

func reviewLiveStream(ctx context.Context, t *testing.T, address, ticketID string, cookie *http.Cookie) *bufio.Reader {
	t.Helper()
	return openLive(ctx, t, address+"/api/v1/tickets/"+ticketID+"/thread/events", cookie, "")
}

func wantLiveTerminal(t *testing.T, stream *bufio.Reader, target string) {
	t.Helper()
	frame := liveFrame(t, stream)
	if !strings.Contains(frame, target) {
		t.Fatalf("wanted %s, got frame %s", target, frame)
	}
	requireClosedStream(t, stream)
}
