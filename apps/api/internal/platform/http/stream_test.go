package http

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
)

func TestEventStreamOutlivesOrdinaryWriteDeadline(t *testing.T) {
	const ordinaryTimeout = 100 * time.Millisecond
	app := NewServer(nil, nil)
	app.Server().WriteTimeout = ordinaryTimeout
	resume := make(chan struct{})
	app.Get("/api/v1/events", func(c fiber.Ctx) error {
		return SendEventStream(c, 3*time.Second, func(ctx context.Context, w *bufio.Writer) {
			if _, err := w.WriteString(": initial\n\n"); err != nil || w.Flush() != nil {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-resume:
			}
			if _, err := w.WriteString(": after timeout\n\n"); err == nil {
				_ = w.Flush()
			}
		})
	})
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- app.Listener(listener, fiber.ListenConfig{DisableStartupMessage: true}) }()
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if err := app.ShutdownWithContext(ctx); err != nil {
			t.Error(err)
		}
		if err := <-done; err != nil {
			t.Error(err)
		}
	})
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+listener.Addr().String()+"/api/v1/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	client := http.Client{Timeout: 4 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	reader := bufio.NewReader(resp.Body)
	line, err := reader.ReadString('\n')
	if err != nil || line != ": initial\n" {
		t.Fatalf("initial chunk: %q %v", line, err)
	}
	time.Sleep(ordinaryTimeout * 2)
	close(resume)
	body, err := io.ReadAll(reader)
	if err != nil || string(body) != "\n: after timeout\n\n" || app.Server().WriteTimeout != ordinaryTimeout {
		t.Fatalf("streaming response: %q %v (server timeout %s)", body, err, app.Server().WriteTimeout)
	}
}
