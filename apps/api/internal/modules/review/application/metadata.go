package application

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type TicketMetadata struct {
	Title           string              `json:"title"`
	Summary         string              `json:"summary"`
	CategoryID      string              `json:"categoryId"`
	SeverityFactors SeverityFactorInput `json:"severityFactors"`
}

type savedTicketMetadata struct {
	Title              string                    `json:"title"`
	Summary            string                    `json:"summary"`
	CategoryID         string                    `json:"categoryId"`
	Severity           ticket.Severity           `json:"severity"`
	SeverityAssessment ticket.SeverityAssessment `json:"severityAssessment"`
}

type TicketMetadataResult struct {
	savedTicketMetadata
	TicketID             string    `json:"ticketId"`
	TicketNumber         string    `json:"ticketNumber"`
	CategoryName         string    `json:"categoryName"`
	ReevaluationRevision int       `json:"reevaluationRevision"`
	UpdatedAt            time.Time `json:"updatedAt"`
}

func (s *Service) UpdateTicketMetadata(
	ctx context.Context,
	actor identity.User,
	ticketID string,
	input TicketMetadata,
) (TicketMetadataResult, error) {
	if err := authorize(actor); err != nil {
		return TicketMetadataResult{}, err
	}
	var result TicketMetadataResult
	var changed bool
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		t, err := s.checkTicket(tx, ticketID, actor.ID)
		if err != nil {
			return err
		}
		after, err := normalizeTicketMetadata(input, s.SeverityPolicy(ctx))
		if err != nil {
			return err
		}
		categoryName, err := s.activeMetadataCategory(tx, after.CategoryID)
		if err != nil {
			return err
		}

		before := savedTicketMetadata{
			Title: t.Title, Summary: t.Summary, CategoryID: t.CategoryID, Severity: t.Severity, SeverityAssessment: t.SeverityAssessment,
		}
		if before.Title != after.Title || before.Summary != after.Summary ||
			before.CategoryID != after.CategoryID || before.SeverityAssessment.Factors != after.SeverityAssessment.Factors {
			if err := s.saveTicketMetadata(tx, actor, &t, before, after); err != nil {
				return err
			}
			changed = true
		}
		result = TicketMetadataResult{
			savedTicketMetadata: savedTicketMetadata{Title: t.Title, Summary: t.Summary, CategoryID: t.CategoryID,
				Severity: t.Severity, SeverityAssessment: t.SeverityAssessment},
			TicketID:             t.ID,
			TicketNumber:         t.TicketNumber,
			CategoryName:         categoryName,
			ReevaluationRevision: t.ReevaluationRevision,
			UpdatedAt:            t.UpdatedAt,
		}
		return nil
	})
	if err != nil {
		return TicketMetadataResult{}, err
	}
	if changed {
		s.dispatchTicketEmbed(ctx, ticketID, "")
	}
	return result, nil
}

func normalizeTicketMetadata(value TicketMetadata, policy ticket.SeverityPolicy) (savedTicketMetadata, error) {
	title, err := domain.RequiredText(value.Title, 200)
	if err != nil {
		return savedTicketMetadata{}, err
	}
	summary, err := domain.RequiredText(value.Summary, 5000)
	if err != nil {
		return savedTicketMetadata{}, err
	}
	categoryID, err := uuid.Parse(value.CategoryID)
	if err != nil || len(value.CategoryID) != 36 || categoryID == uuid.Nil {
		return savedTicketMetadata{}, domain.ErrInvalid
	}
	assessment, err := value.SeverityFactors.assessmentWithPolicy(policy)
	if err != nil {
		return savedTicketMetadata{}, err
	}
	return savedTicketMetadata{
		Title: title, Summary: summary, CategoryID: categoryID.String(), Severity: assessment.Level, SeverityAssessment: assessment,
	}, nil
}

func (s *Service) saveTicketMetadata(
	ctx context.Context,
	actor identity.User,
	t *ticket.Ticket,
	before savedTicketMetadata,
	after savedTicketMetadata,
) error {
	if s.reevalStore == nil {
		return errors.New("reviewer ticket metadata requires a re-evaluation store")
	}
	t.Title = after.Title
	t.Summary = after.Summary
	t.CategoryID = after.CategoryID
	t.SetSeverity(after.SeverityAssessment)
	t.ReevaluationRevision++
	t.UpdatedAt = s.now().UTC().Truncate(time.Microsecond)
	if err := s.tickets.SaveState(ctx, *t); err != nil {
		return err
	}
	if err := s.reevalStore.OutdateTicketReevaluations(ctx, t.ID); err != nil {
		return err
	}

	fields := []string{}
	labels := []string{}
	for _, field := range []struct {
		name, label string
		changed     bool
	}{
		{name: "title", label: "หัวข้อเรื่อง", changed: before.Title != after.Title},
		{name: "summary", label: "สรุปรายละเอียดปัญหา", changed: before.Summary != after.Summary},
		{name: "categoryId", label: "หมวดหมู่ปัญหา", changed: before.CategoryID != after.CategoryID},
		{name: "severity", label: "ระดับความรุนแรง", changed: before.SeverityAssessment.Factors != after.SeverityAssessment.Factors},
	} {
		if field.changed {
			fields = append(fields, field.name)
			labels = append(labels, field.label)
		}
	}
	if err := s.tickets.AppendActivity(ctx, ticket.PublicActivityEvent{
		TicketID:  t.ID,
		Type:      ticket.TicketUpdated,
		ActorID:   &actor.ID,
		ActorRole: "REVIEWER",
		Summary:   "แก้ไขข้อมูลเรื่อง (" + strings.Join(labels, ", ") + ")",
		CreatedAt: t.UpdatedAt,
	}); err != nil {
		return err
	}
	return s.record(ctx, actor, "TICKET", t.ID, "UPDATE_TICKET", map[string]any{
		"changedFields": fields, "before": before, "after": after,
	})
}

func (s *Service) activeMetadataCategory(ctx context.Context, id string) (string, error) {
	name, active, err := s.refs.ActiveCategoryName(ctx, id)
	if err != nil {
		return "", err
	}
	if !active {
		return "", domain.ErrCategoryUnavailable
	}
	return name, nil
}
