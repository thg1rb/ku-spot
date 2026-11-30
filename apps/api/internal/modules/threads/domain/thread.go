package domain

import (
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

var (
	ErrDenied   = errors.New("thread access denied")
	ErrReadOnly = errors.New("thread is read-only")
	ErrBody     = errors.New("invalid thread body")
)

type Message struct {
	ID                   string        `json:"id"`
	TicketID             string        `json:"ticketId"`
	AuthorID             string        `json:"authorId"`
	AuthorRole           identity.Role `json:"authorRole"`
	AuthorUsername       string        `json:"authorUsername"`
	AuthorDepartmentID   *string       `json:"authorDepartmentId"`
	AuthorDepartmentName *string       `json:"authorDepartmentName"`
	Body                 string        `json:"body"`
	CreatedAt            time.Time     `json:"createdAt"`
}

func Author(actor identity.User, reporter, assigned, request bool) (identity.Role, *string, error) {
	if !actor.IsActive || slices.Contains(actor.Roles, identity.Administrator) {
		return "", nil, ErrDenied
	}
	staff := slices.Contains(actor.Roles, identity.Staff) && actor.DepartmentID != nil && assigned
	reviewer := slices.Contains(actor.Roles, identity.Reviewer)
	if request {
		if !staff && !reviewer {
			return "", nil, ErrDenied
		}
		if reporter {
			return "", nil, ticket.ErrSeparationOfDuties
		}
	}
	switch {
	case reporter:
		return identity.Reporter, nil, nil
	case staff:
		return identity.Staff, actor.DepartmentID, nil
	case reviewer:
		return identity.Reviewer, nil, nil
	default:
		return "", nil, ErrDenied
	}
}

func NormalizeBody(body string) (string, error) {
	body = strings.TrimSpace(body)
	if body == "" || strings.ContainsRune(body, 0) || utf8.RuneCountInString(body) > 5000 {
		return "", ErrBody
	}
	return body, nil
}
