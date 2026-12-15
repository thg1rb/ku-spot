package http

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	auth "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

const EventsPath = "/tickets/:ticketId/thread/events"

type liveHandler struct {
	reader                       application.LiveReader
	broker                       application.Broker
	heartbeat, recheck, lifetime time.Duration
}

func RegisterEvents(r fiber.Router, reader application.LiveReader, broker application.Broker, h *auth.Handler) {
	live := liveHandler{reader: reader, broker: broker, heartbeat: 25 * time.Second, recheck: time.Minute, lifetime: 10 * time.Minute}
	r.Get(EventsPath, h.OptionalThreadAuth, auth.RequireAuth, live.open(h))
}

func (h liveHandler) open(authHandler *auth.Handler) fiber.Handler {
	return func(c fiber.Ctx) error {
		id, err := uuid.Parse(c.Params("ticketId"))
		if err != nil {
			return apperror.Invalid
		}
		cursor, err := readCursor(c)
		if err != nil {
			return err
		}
		ticketID := id.String()
		actor, _ := auth.Actor(c)
		if err := h.reader.Admit(c.Context(), ticketID, actor); err != nil {
			return mapError(err)
		}
		sub, err := h.broker.Subscribe(ticketID, actor.ID)
		if errors.Is(err, application.ErrStreamLimitReached) {
			return apperror.New(429, "RATE_LIMITED", "Too many active streams.")
		}
		if err != nil {
			return apperror.Unavailable
		}
		stream := liveStream{
			handler: h, ticketID: ticketID, userID: actor.ID, cursor: cursor,
			session: authHandler.StreamSession(c), sub: sub,
		}
		requestID := strings.Clone(c.GetRespHeader("X-Request-Id"))
		err = platform.SendEventStream(c, h.lifetime, stream.write(requestID))
		if err != nil {
			sub.Release()
		}
		return err
	}
}

func readCursor(c fiber.Ctx) (string, error) {
	cursor := c.Get("Last-Event-ID")
	if cursor == "" {
		cursor = c.Query("afterId")
	}
	if cursor == "" {
		return "", nil
	}
	id, err := uuid.Parse(cursor)
	if err != nil {
		return "", apperror.Invalid
	}
	return id.String(), nil
}

type liveStream struct {
	handler                  liveHandler
	writer                   *bufio.Writer
	ticketID, userID, cursor string
	session                  application.SessionReader
	sub                      application.Subscription
}

func (s *liveStream) write(requestID string) func(context.Context, *bufio.Writer) {
	return func(ctx context.Context, w *bufio.Writer) {
		defer s.sub.Release()
		s.writer = w
		if err := s.run(ctx); err != nil && ctx.Err() == nil {
			slog.Debug("private thread stream ended", "request_id", requestID, "error", apperror.Diagnostic(err))
		}
	}
}

func (s *liveStream) run(ctx context.Context) error {
	heartbeat := time.NewTicker(s.handler.heartbeat)
	defer heartbeat.Stop()
	recheck := time.NewTicker(s.handler.recheck)
	defer recheck.Stop()
	if err := s.keepalive(); err != nil {
		return err
	}
	for {
		closed, err := s.refresh(ctx)
		if closed || err != nil {
			return err
		}
		waiting := true
		for waiting {
			select {
			case <-ctx.Done():
				return nil
			case <-s.sub.Done():
				return nil
			case <-s.sub.Updates():
				waiting = false
			case <-recheck.C:
				waiting = false
			case <-heartbeat.C:
				if err := s.keepalive(); err != nil {
					return err
				}
			}
		}
	}
}

func (s *liveStream) refresh(ctx context.Context) (bool, error) {
	if s.stopped(ctx) {
		return true, nil
	}
	for range len(s.sub.Updates()) {
		<-s.sub.Updates()
	}
	queryCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	state, err := s.handler.reader.Read(queryCtx, s.ticketID, s.userID, s.cursor, s.session)
	if s.stopped(ctx) {
		return true, nil
	}
	switch {
	case errors.Is(err, domain.ErrDenied), errors.Is(err, apperror.Unauthenticated):
		return true, s.event("access.revoked", "", map[string]string{"ticketId": s.ticketID, "reason": "ACCESS_REVOKED"})
	case errors.Is(err, ticket.ErrNotFound):
		return true, s.stateChanged("VOIDED", false, nil)
	case errors.Is(err, application.ErrUnknownCursor):
		return true, s.event("resync", "", map[string]string{"ticketId": s.ticketID})
	case err != nil:
		return true, err
	}
	return s.deliver(ctx, state)
}

func (s *liveStream) deliver(ctx context.Context, state application.Thread) (bool, error) {
	status := state.TicketStatus
	if status == ticket.Resolved {
		return true, s.stateChanged(status, false, nil)
	}
	if status != ticket.WaitingInformation && status != ticket.InProgress {
		return true, s.event("resync", "", map[string]string{"ticketId": s.ticketID})
	}
	for i, message := range state.Messages {
		if s.stopped(ctx) {
			return true, nil
		}
		if len(s.sub.Updates()) > 0 {
			return false, nil
		}
		if status == ticket.InProgress && message.MessageType == domain.MessageTypeSessionClosed && i == len(state.Messages)-1 {
			return true, s.stateChanged(status, state.CanView, &message)
		}
		if err := s.event("message.created", message.ID, message); err != nil {
			return true, err
		}
		s.cursor = message.ID
	}
	if status == ticket.InProgress {
		return true, s.stateChanged(status, state.CanView, nil)
	}
	return false, nil
}

func (s *liveStream) stopped(ctx context.Context) bool {
	select {
	case <-ctx.Done():
		return true
	case <-s.sub.Done():
		return true
	default:
		return false
	}
}

func (s *liveStream) stateChanged(status ticket.TicketStatus, canView bool, message *domain.Message) error {
	data := struct {
		TicketID string              `json:"ticketId"`
		Status   ticket.TicketStatus `json:"ticketStatus"`
		CanView  bool                `json:"canView"`
		CanPost  bool                `json:"canPost"`
		Message  *domain.Message     `json:"message,omitempty"`
	}{TicketID: s.ticketID, Status: status, CanView: canView, Message: message}
	return s.event("thread.state_changed", "", data)
}

func (s *liveStream) event(name, id string, data any) error {
	payload, err := json.Marshal(data)
	if err != nil {
		return err
	}
	if id != "" {
		if _, err := fmt.Fprintf(s.writer, "id: %s\n", id); err != nil {
			return err
		}
	}
	if _, err := fmt.Fprintf(s.writer, "event: %s\ndata: %s\n\n", name, payload); err != nil {
		return err
	}
	return s.writer.Flush()
}

func (s *liveStream) keepalive() error {
	if _, err := s.writer.WriteString(": keepalive\n\n"); err != nil {
		return err
	}
	return s.writer.Flush()
}
