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
	Live          LivePublisher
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
		if err := s.hydrateThreadImages(tx, result.Messages); err != nil {
			return err
		}
		result.CanPost = result.TicketStatus == ticket.WaitingInformation
		result.CanView = result.CanPost || len(result.Messages) > 0
		return nil
	})
	return result, err
}

func (s Service) hydrateThreadImages(ctx context.Context, messages []domain.Message) error {
	if len(messages) > 0 && s.Images != nil {
		ids := make([]string, 0, len(messages))
		for _, m := range messages {
			ids = append(ids, m.ID)
		}
		images, err := s.Images.ListByMessageIDs(ctx, ids)
		if err != nil {
			return err
		}
		for i := range messages {
			messages[i].Images = images[messages[i].ID]
		}
	}
	for i := range messages {
		if messages[i].Images == nil {
			messages[i].Images = []domain.Image{}
		}
	}
	return nil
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
		return s.writeLockedThread(tx, id, actor, body, imageIDs, request, &result)
	})
	if err == nil && s.Live != nil {
		s.Live.Publish(id)
	}
	if err == nil && request {
		s.Notifications.Wake()
	}
	return result, err
}

func validateThreadWriteStatus(status ticket.TicketStatus, request bool) error {
	if request {
		if status != ticket.Confirmed && status != ticket.InProgress {
			return ticket.ErrTransition
		}
	} else if status != ticket.WaitingInformation {
		return domain.ErrReadOnly
	}
	return nil
}

func (s Service) insertThreadMessage(
	ctx context.Context, id, actorID string, role identity.Role, dept *string, body string, imageIDs []string, request bool, now time.Time,
) (domain.Message, error) {
	messageType := domain.MessageTypeUser
	if request {
		messageType = domain.MessageTypeSessionOpened
	}
	message, err := s.Store.Insert(ctx, domain.Message{ID: uuid.NewString(), TicketID: id, AuthorID: actorID,
		AuthorRole: role, AuthorDepartmentID: dept, Body: body, CreatedAt: now, MessageType: messageType})
	if err != nil {
		return message, err
	}
	message.Images = []domain.Image{}
	if len(imageIDs) > 0 {
		message.Images, err = s.Images.BindToThreadMessage(ctx, actorID, id, message.ID, imageIDs)
		if err != nil {
			return message, err
		}
	}
	return message, nil
}

func (s Service) threadAuditDetails(
	ctx context.Context, t *ticket.Ticket, actor identity.User, role identity.Role, dept *string,
	message domain.Message, request bool, now time.Time,
) (string, map[string]any, error) {
	action := "POST_THREAD_MESSAGE"
	details := map[string]any{"messageId": message.ID, "authorRole": role}
	if !request {
		ids := make([]string, 0, len(message.Images))
		for _, img := range message.Images {
			ids = append(ids, img.ID)
		}
		details["imageCount"], details["imageIds"] = len(ids), ids
	}
	if request {
		old := t.Status
		t.Status, t.UpdatedAt = ticket.WaitingInformation, now
		if err := s.Store.SaveState(ctx, *t); err != nil {
			return "", nil, err
		}
		activityID := uuid.NewString()
		if err := s.Store.AppendActivity(ctx, ticket.PublicActivityEvent{ID: activityID, TicketID: message.TicketID, Type: ticket.StatusChanged,
			ActorID: &actor.ID, ActorRole: string(role), DepartmentID: dept, OldStatus: &old, NewStatus: &t.Status,
			Summary: "ขอข้อมูลเพิ่มเติมจากผู้แจ้งปัญหา", CreatedAt: now}); err != nil {
			return "", nil, err
		}
		action = "REQUEST_ADDITIONAL_INFO"
		details["activityId"], details["oldStatus"], details["newStatus"] = activityID, old, t.Status
	}

	return action, details, nil
}

func (s Service) recordThreadAudit(ctx context.Context, id string, actor identity.User, action string, details map[string]any) error {
	entry := audit.Entry{EntityType: "TICKET", EntityID: id, Action: action, ActorType: "USER", ActorUserID: &actor.ID,
		DepartmentID: actor.DepartmentID, Details: details}
	for _, r := range actor.Roles {
		entry.ActorRoles = append(entry.ActorRoles, string(r))
	}
	return s.Audit.Record(ctx, entry)
}

func (s Service) writeLockedThread(
	tx context.Context, id string, actor identity.User, body string, imageIDs []string, request bool, result *RequestResult,
) error {

	t, err := s.Store.Lock(tx, id)
	if err != nil {
		return err
	}
	role, dept, err := s.author(tx, id, actor, request)
	if err != nil {
		return err
	}
	if err := validateThreadWriteStatus(t.Status, request); err != nil {
		return err
	}
	if len(imageIDs) > 0 && s.Images == nil {
		return ErrImagesUnavailable
	}
	now := s.Now().UTC()
	result.Message, err = s.insertThreadMessage(tx, id, actor.ID, role, dept, body, imageIDs, request, now)
	if err != nil {
		return err
	}
	action, details, err := s.threadAuditDetails(tx, &t, actor, role, dept, result.Message, request, now)
	if err != nil {
		return err
	}
	result.TicketStatus = t.Status
	if err := s.recordThreadAudit(tx, id, actor, action, details); err != nil {
		return err
	}
	if !request {
		return nil
	}
	return s.Notifications.Enqueue(tx, notifications.Event{
		Type: notifications.WaitingInformation, TicketID: id, AuthorID: actor.ID,
		MessageID: result.Message.ID,
	})
}
