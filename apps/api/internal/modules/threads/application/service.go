package application

import (
	"context"
	"time"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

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

type Service struct {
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
		result.CanPost = result.TicketStatus == ticket.WaitingInformation
		result.CanView = result.CanPost || len(result.Messages) > 0
		return nil
	})
	return result, err
}

func (s Service) Write(ctx context.Context, id string, actor identity.User, body string, request bool) (RequestResult, error) {
	result := RequestResult{}
	body, err := domain.NormalizeBody(body)
	if err != nil {
		return result, err
	}
	err = s.Store.WithTx(ctx, func(tx context.Context) error {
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
		now := s.Now().UTC()
		result.Message, err = s.Store.Insert(tx, domain.Message{ID: uuid.NewString(), TicketID: id, AuthorID: actor.ID,
			AuthorRole: role, AuthorDepartmentID: dept, Body: body, CreatedAt: now})
		if err != nil {
			return err
		}
		action := "POST_THREAD_MESSAGE"
		details := map[string]any{"messageId": result.Message.ID, "authorRole": role}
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
