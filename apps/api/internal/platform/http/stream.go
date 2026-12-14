package http

import (
	"bufio"
	"context"
	"io"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/valyala/fasthttp"
)

const streamWriteTimeout = 5 * time.Second

type streamBody struct {
	io.ReadCloser
	cancel      context.CancelFunc
	setDeadline func(time.Time) error
}

func (s streamBody) Read(p []byte) (int, error) {
	n, err := s.ReadCloser.Read(p)
	if deadlineErr := s.setDeadline(time.Now().Add(streamWriteTimeout)); deadlineErr != nil {
		return 0, deadlineErr
	}
	return n, err
}

func (s streamBody) Close() error {
	s.cancel()
	return s.ReadCloser.Close()
}

// SendEventStream separates the stream lifetime from the request admission deadline.
// fasthttp honors a deadline explicitly set by the handler for this response.
func SendEventStream(c fiber.Ctx, lifetime time.Duration, write func(context.Context, *bufio.Writer)) error {
	request := c.RequestCtx()
	if err := request.SetWriteDeadline(time.Now().Add(streamWriteTimeout)); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Context()), lifetime)
	c.Set("Content-Type", "text/event-stream; charset=utf-8")
	c.Set("Cache-Control", "no-cache, no-transform")
	c.Set("X-Accel-Buffering", "no")
	c.Response().ImmediateHeaderFlush = true
	body := fasthttp.NewStreamReader(func(w *bufio.Writer) {
		defer cancel()
		write(ctx, w)
	})
	request.Response.SetBodyStream(streamBody{ReadCloser: body, cancel: cancel, setDeadline: request.Conn().SetWriteDeadline}, -1)
	return nil
}
