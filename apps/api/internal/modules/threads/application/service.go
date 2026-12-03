package application

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

var ErrImagesUnavailable = errors.New("thread images service unavailable")

type Store interface {
	Snapshot(context.Context, func(context.Context) error) error
	WithTx(context.Context, func(context.Context) error) error
	Status(context.Context, string) (ticket.TicketStatus, error)
	Lock(context.Context, string) (ticket.Ticket, error)
	IsConfirmedReporter(context.Context, string, string) (bool, error)
	Assigned(context.Context, string, *string) (bool, error)
	List(context.Context, string) ([]domain.Message, error)
	Insert(context.Context, domain.Message) (domain.Message, error)
	SaveState(context.Context, ticket.Ticket) error
	AppendActivity(context.Context, ticket.PublicActivityEvent) error
}

type Audit interface {
	Record(context.Context, audit.Entry) error
}
type Notifications interface {
	Enqueue(context.Context, notifications.Event) error
	Wake()
}

type Images interface {
	BindToThreadMessage(context.Context, string, string, string, []string) ([]domain.Image, error)
	ListByMessageIDs(context.Context, []string) (map[string][]domain.Image, error)
}

type Service struct {
	Images        Images
	Store         Store
	Audit         Audit
	Notifications Notifications
	Now           func() time.Time
}

type Thread struct {
	TicketStatus ticket.TicketStatus `json:"ticketStatus"`
	CanView      bool                `json:"canView"`
	CanPost      bool                `json:"canPost"`
	Messages     []domain.Message    `json:"messages"`
}

type RequestResult struct {
	TicketStatus ticket.TicketStatus `json:"ticketStatus"`
	Message      domain.Message      `json:"message"`
}

func (s Service) author(ctx context.Context, id string, actor identity.User, request bool) (identity.Role, *string, error) {
	reporter, err := s.Store.IsConfirmedReporter(ctx, id, actor.ID)
	if err != nil {
		return "", nil, err
	}
	assigned, err := s.Store.Assigned(ctx, id, actor.DepartmentID)
	if err != nil {
		return "", nil, err
	}
	return domain.Author(actor, reporter, assigned, request)
}

// Access checks participant eligibility against the transaction or read snapshot supplied by the caller.
func (s Service) Access(ctx context.Context, id string, actor identity.User) (ticket.TicketStatus, error) {
	status, err := s.Store.Status(ctx, id)
	if err != nil {
		return "", err
	}
	_, _, err = s.author(ctx, id, actor, false)
	return status, err
}

func (s Service) WithWritable(ctx context.Context, id string, actor identity.User, run func(context.Context) error) error {
	return s.Store.WithTx(ctx, func(tx context.Context) error {
		t, err := s.Store.Lock(tx, id)
		if err != nil {
			return err
		}
		if _, _, err := s.author(tx, id, actor, false); err != nil {
			return err
		}
		if t.Status != ticket.WaitingInformation {
			return domain.ErrReadOnly
		}
		return run(tx)
	})
}

func (s Service) Get(ctx context.Context, id string, actor identity.User) (Thread, error) {
	result := Thread{Messages: []domain.Message{}}
	err := s.Store.Snapshot(ctx, func(tx context.Context) error {
		var err error
		result.TicketStatus, err = s.Store.Status(tx, id)
		if err != nil {
			return err
		}
		if _, _, err = s.author(tx, id, actor, false); err != nil {
			return err
		}
		if result.TicketStatus == ticket.WaitingInformation || result.TicketStatus == ticket.InProgress {
			result.Messages, err = s.Store.List(tx, id)
			if err != nil {
				return err
			}
		}
		if len(result.Messages) > 0 && s.Images != nil {
			ids := make([]string, 0, len(result.Messages))
			for _, m := range result.Messages {
				ids = append(ids, m.ID)
			}
			images, err := s.Images.ListByMessageIDs(tx, ids)
			if err != nil {
				return err
			}
			for i := range result.Messages {
				result.Messages[i].Images = images[result.Messages[i].ID]
			}
		}
		for i := range result.Messages {
			if result.Messages[i].Images == nil {
				result.Messages[i].Images = []domain.Image{}
			}
		}
		result.CanPost = result.TicketStatus == ticket.WaitingInformation
		result.CanView = result.CanPost || len(result.Messages) > 0
		return nil
	})
	return result, err
}

func (s Service) OpenThread(ctx context.Context, id string, actor identity.User) (RequestResult, error) {
	return s.write(ctx, id, actor, "", nil, true)
}

func (s Service) PostMessage(ctx context.Context, id string, actor identity.User, body string, ids []string) (domain.Message, error) {
	body, err := domain.ValidateUserMessage(body, len(ids))
	if err != nil {
		return domain.Message{}, err
	}
	result, err := s.write(ctx, id, actor, body, ids, false)
	return result.Message, err
}

func (s Service) RecordSessionClosed(ctx context.Context, id string, actor identity.User, now time.Time) error {
	_, err := s.Store.Insert(ctx, domain.Message{
		ID: uuid.NewString(), TicketID: id, AuthorID: actor.ID, AuthorRole: identity.Staff,
		AuthorDepartmentID: actor.DepartmentID, MessageType: domain.MessageTypeSessionClosed, CreatedAt: now,
	})
	return err
}

func (s Service) write(ctx context.Context, id string, actor identity.User, body string, imageIDs []string, request bool) (RequestResult, error) {
	result := RequestResult{}
	err := s.Store.WithTx(ctx, func(tx context.Context) error {
		t, err := s.Store.Lock(tx, id)
		if err != nil {
			return err
		}
		role, dept, err := s.author(tx, id, actor, request)
		if err != nil {
			return err
		}
		if request {
			if t.Status != ticket.Confirmed && t.Status != ticket.InProgress {
				return ticket.ErrTransition
			}
		} else if t.Status != ticket.WaitingInformation {
			return domain.ErrReadOnly
		}
		if len(imageIDs) > 0 && s.Images == nil {
			return ErrImagesUnavailable
		}
		now := s.Now().UTC()
		messageType := domain.MessageTypeUser
		if request {
			messageType = domain.MessageTypeSessionOpened
		}
		result.Message, err = s.Store.Insert(tx, domain.Message{ID: uuid.NewString(), TicketID: id, AuthorID: actor.ID,
			AuthorRole: role, AuthorDepartmentID: dept, Body: body, CreatedAt: now, MessageType: messageType})
		if err != nil {
			return err
		}
		result.Message.Images = []domain.Image{}
		if len(imageIDs) > 0 {
			result.Message.Images, err = s.Images.BindToThreadMessage(tx, actor.ID, id, result.Message.ID, imageIDs)
			if err != nil {
				return err
			}
		}
		action := "POST_THREAD_MESSAGE"
		details := map[string]any{"messageId": result.Message.ID, "authorRole": role}
		if !request {
			ids := make([]string, 0, len(result.Message.Images))
			for _, img := range result.Message.Images {
				ids = append(ids, img.ID)
			}
			details["imageCount"], details["imageIds"] = len(ids), ids
		}
		if request {
			old := t.Status
			t.Status, t.UpdatedAt = ticket.WaitingInformation, now
			if err := s.Store.SaveState(tx, t); err != nil {
				return err
			}
			activityID := uuid.NewString()
			if err := s.Store.AppendActivity(tx, ticket.PublicActivityEvent{ID: activityID, TicketID: id, Type: ticket.StatusChanged,
				ActorID: &actor.ID, ActorRole: string(role), DepartmentID: dept, OldStatus: &old, NewStatus: &t.Status,
				Summary: "ขอข้อมูลเพิ่มเติมจากผู้แจ้งปัญหา", CreatedAt: now}); err != nil {
				return err
			}
			action = "REQUEST_ADDITIONAL_INFO"
			details["activityId"], details["oldStatus"], details["newStatus"] = activityID, old, t.Status
		}
		result.TicketStatus = t.Status
		entry := audit.Entry{EntityType: "TICKET", EntityID: id, Action: action, ActorType: "USER", ActorUserID: &actor.ID,
			DepartmentID: actor.DepartmentID, Details: details}
		for _, r := range actor.Roles {
			entry.ActorRoles = append(entry.ActorRoles, string(r))
		}
		if err := s.Audit.Record(tx, entry); err != nil {
			return err
		}
		if !request {
			return nil
		}
		return s.Notifications.Enqueue(tx, notifications.Event{
			Type: notifications.WaitingInformation, TicketID: id, AuthorID: actor.ID,
			MessageID: result.Message.ID,
		})
	})
	if err == nil && request {
		s.Notifications.Wake()
	}
	return result, err
}
