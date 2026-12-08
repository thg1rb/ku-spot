package application

import (
	"context"
	"errors"
	"slices"

	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type Store interface {
	WithTx(context.Context, func(context.Context) error) error
	Snapshot(context.Context, func(context.Context) error) error
	Lock(context.Context, string) (ticket.Ticket, error)
	IsConfirmedReporter(context.Context, string, string) (bool, error)
	Own(context.Context, string, string) (*domain.Submission, error)
	Aggregate(context.Context, string) (domain.Aggregate, error)
	Create(context.Context, string, string, domain.Input) (domain.Submission, error)
}

type Service struct {
	Store Store
	Audit interface {
		Record(context.Context, audit.Entry) error
	}
}

type Result struct {
	Submission domain.Submission `json:"submission"`
	Aggregate  domain.Aggregate  `json:"aggregate"`
}

var (
	ErrAlreadySubmitted = apperror.New(409, "FEEDBACK_ALREADY_SUBMITTED", "Feedback has already been submitted for this Ticket and cannot be edited.")
	ErrValidation       = apperror.New(422, "VALIDATION_ERROR", "Provide four satisfaction verdicts, valid reasons for each dissatisfied operational dimension, and an optional comment of up to 2000 characters.")
	ErrTransition       = apperror.New(409, "TRANSITION_FORBIDDEN", "Feedback requires a resolved Ticket.")
)

func (s Service) Write(ctx context.Context, id string, actor identity.User, in domain.Input) (Result, error) {
	var result Result
	in = in.Normalized()
	err := s.Store.WithTx(ctx, func(tx context.Context) error {
		if err := s.checkFeedbackEligibility(tx, id, actor.ID); err != nil {
			return err
		}
		if !in.Valid() {
			return ErrValidation
		}
		var err error
		result.Submission, err = s.Store.Create(tx, id, actor.ID, in)
		if errors.Is(err, domain.ErrAlreadySubmitted) {
			return ErrAlreadySubmitted
		}
		if err != nil {
			return err
		}
		entry := audit.Entry{EntityType: "TICKET", EntityID: id, Action: "SUBMIT_FEEDBACK", ActorType: "USER", ActorUserID: &actor.ID,
			DepartmentID: actor.DepartmentID, Details: map[string]any{"feedbackId": result.Submission.ID}}
		for _, role := range actor.Roles {
			entry.ActorRoles = append(entry.ActorRoles, string(role))
		}
		if err := s.Audit.Record(tx, entry); err != nil {
			return err
		}
		result.Aggregate, err = s.Store.Aggregate(tx, id)
		return err
	})
	return result, err
}

func (s Service) checkFeedbackEligibility(ctx context.Context, id, actorID string) error {
	t, err := s.Store.Lock(ctx, id)
	if err != nil {
		return err
	}
	if t.Status != ticket.Resolved {
		return ErrTransition
	}
	allowed, err := s.Store.IsConfirmedReporter(ctx, id, actorID)
	if err != nil {
		return err
	}
	if !allowed {
		return apperror.Forbidden
	}
	prior, err := s.Store.Own(ctx, id, actorID)
	if err != nil {
		return err
	}
	if prior != nil {
		return ErrAlreadySubmitted
	}
	return nil
}

func (s Service) Public(ctx context.Context, id string, actor *identity.User) (domain.Aggregate, bool, *domain.Submission, error) {
	var aggregate domain.Aggregate
	var own *domain.Submission
	var canSubmit bool
	err := s.Store.Snapshot(ctx, func(tx context.Context) error {
		var err error
		aggregate, err = s.Store.Aggregate(tx, id)
		if err != nil || actor == nil || !actor.IsActive || slices.Contains(actor.Roles, identity.Administrator) {
			return err
		}
		eligible, err := s.Store.IsConfirmedReporter(tx, id, actor.ID)
		if err != nil || !eligible {
			return err
		}
		own, err = s.Store.Own(tx, id, actor.ID)
		canSubmit = err == nil && own == nil
		return err
	})
	return aggregate, canSubmit, own, err
}
