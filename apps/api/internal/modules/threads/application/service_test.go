package application_test

import (
	"context"
	"errors"
	"testing"
	"time"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type threadStore struct {
	application.Store
	current  ticket.Ticket
	messages []domain.Message
}

func (s *threadStore) Snapshot(ctx context.Context, run func(context.Context) error) error {
	return run(ctx)
}
func (s *threadStore) WithTx(ctx context.Context, run func(context.Context) error) error {
	return run(ctx)
}
func (s *threadStore) Status(context.Context, string) (ticket.TicketStatus, error) {
	return s.current.Status, nil
}
func (s *threadStore) Lock(context.Context, string) (ticket.Ticket, error) {
	return s.current, nil
}
func (s *threadStore) IsConfirmedReporter(context.Context, string, string) (bool, error) {
	return false, nil
}
func (s *threadStore) Assigned(context.Context, string, *string) (bool, error) {
	return true, nil
}
func (s *threadStore) List(context.Context, string) ([]domain.Message, error) {
	return s.messages, nil
}
func (s *threadStore) Insert(_ context.Context, message domain.Message) (domain.Message, error) {
	s.messages = append(s.messages, message)
	return message, nil
}
func (s *threadStore) SaveState(_ context.Context, current ticket.Ticket) error {
	s.current = current
	return nil
}
func (s *threadStore) AppendActivity(context.Context, ticket.PublicActivityEvent) error {
	return nil
}

type threadEvents struct{}

func (threadEvents) Record(context.Context, audit.Entry) error          { return nil }
func (threadEvents) Enqueue(context.Context, notifications.Event) error { return nil }
func (threadEvents) Wake()                                              {}

func TestGetThreadWithoutImageService(t *testing.T) {
	store := &threadStore{
		current:  ticket.Ticket{Status: ticket.WaitingInformation},
		messages: []domain.Message{{ID: "first"}, {ID: "second"}},
	}
	service := application.Service{Store: store}
	department := "department"
	actor := identity.User{ID: "staff", IsActive: true, Roles: []identity.Role{identity.Staff}, DepartmentID: &department}

	result, err := service.Get(t.Context(), "ticket", actor)
	if err != nil || len(result.Messages) != 2 {
		t.Fatalf("get thread: messages=%v, error=%v", result.Messages, err)
	}
	for _, message := range result.Messages {
		if message.Images == nil || len(message.Images) != 0 {
			t.Errorf("message %s: want non-nil empty images, got %#v", message.ID, message.Images)
		}
	}
}

func TestWriteThreadWithoutImageService(t *testing.T) {
	store := &threadStore{current: ticket.Ticket{Status: ticket.Confirmed}}
	service := application.Service{Store: store, Audit: threadEvents{}, Notifications: threadEvents{}, Now: time.Now}
	department := "department"
	actor := identity.User{ID: "staff", IsActive: true, Roles: []identity.Role{identity.Staff}, DepartmentID: &department}

	opened, err := service.OpenThread(t.Context(), "ticket", actor)
	if err != nil || opened.TicketStatus != ticket.WaitingInformation ||
		opened.Message.MessageType != domain.MessageTypeSessionOpened || opened.Message.Images == nil {
		t.Fatalf("open thread: result=%+v, error=%v", opened, err)
	}

	message, err := service.PostMessage(t.Context(), "ticket", actor, "More context", nil)
	if err != nil || message.Body != "More context" || message.Images == nil || len(message.Images) != 0 {
		t.Fatalf("post text: message=%+v, error=%v", message, err)
	}

	_, err = service.PostMessage(t.Context(), "ticket", actor, "", []string{"attachment"})
	if !errors.Is(err, application.ErrImagesUnavailable) {
		t.Fatalf("post image: got %v, want ErrImagesUnavailable", err)
	}
	if len(store.messages) != 2 {
		t.Fatalf("failed post inserted a message: got %d messages, want 2", len(store.messages))
	}
}

type commitThreadStore struct {
	*threadStore
	commitErr error
	committed bool
}

func (s *commitThreadStore) WithTx(ctx context.Context, run func(context.Context) error) error {
	if err := run(ctx); err != nil {
		return err
	}
	s.committed = s.commitErr == nil
	return s.commitErr
}

type publisherFunc func(string)

func (p publisherFunc) Publish(ticketID string) { p(ticketID) }

func TestPostPublishesAfterSuccessfulCommit(t *testing.T) {
	rollback := errors.New("transaction commit failed")
	for _, tc := range []struct {
		name     string
		err      error
		expected int
	}{{"commit", nil, 1}, {"rollback", rollback, 0}} {
		t.Run(tc.name, func(t *testing.T) {
			store := &commitThreadStore{
				threadStore: &threadStore{current: ticket.Ticket{Status: ticket.WaitingInformation}},
				commitErr:   tc.err,
			}
			published := 0
			service := application.Service{Store: store, Audit: threadEvents{}, Now: time.Now}
			service.Live = publisherFunc(func(id string) {
				if id != "ticket" || !store.committed {
					t.Fatalf("published before commit: %q", id)
				}
				published++
			})
			department := "department"
			actor := identity.User{ID: "staff", IsActive: true, Roles: []identity.Role{identity.Staff}, DepartmentID: &department}
			_, err := service.PostMessage(t.Context(), "ticket", actor, "More context", nil)
			if !errors.Is(err, tc.err) || published != tc.expected {
				t.Fatalf("err=%v, published=%d", err, published)
			}
		})
	}
}

func TestReviewerCannotAccessThread(t *testing.T) {
	service := application.Service{Store: &threadStore{current: ticket.Ticket{Status: ticket.Confirmed}}}
	actor := identity.User{ID: "reviewer", IsActive: true, Roles: []identity.Role{identity.Reviewer}}
	if _, err := service.Get(t.Context(), "ticket", actor); !errors.Is(err, domain.ErrDenied) {
		t.Errorf("read thread: got %v, want ErrDenied", err)
	}
	if _, err := service.OpenThread(t.Context(), "ticket", actor); !errors.Is(err, domain.ErrDenied) {
		t.Errorf("open thread: got %v, want ErrDenied", err)
	}
}
