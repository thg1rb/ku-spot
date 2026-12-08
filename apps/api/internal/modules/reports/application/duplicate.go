package application

import (
	"context"

	"github.com/google/uuid"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

func (s *Service) DuplicateDraft(ctx context.Context, actor identity.User, id string) (domain.Report, error) {
	if err := authorize(actor, true); err != nil {
		return domain.Report{}, err
	}
	var draft domain.Report
	var createdKeys []string
	committed := false
	defer func() {
		if !committed && len(createdKeys) > 0 {
			s.media.DeleteObjects(ctx, createdKeys)
		}
	}()

	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		// Retention locks this same row before collecting and deleting its images.
		source, err := s.repo.Find(tx, id, true)
		if err != nil {
			return err
		}
		if err := source.Guard(actor.ID, domain.Rejected, domain.Cancelled); err != nil {
			return err
		}
		location, err := s.locationForDuplicate(tx, source.Location)
		if err != nil {
			return err
		}
		now := s.now().UTC()
		draft = domain.Report{
			ID: uuid.NewString(), ReporterID: actor.ID, Status: domain.Draft, Version: 1,
			Title: source.Title, Description: source.Description, Location: location,
			CreatedAt: now, UpdatedAt: now,
		}
		if err := s.repo.Insert(tx, draft); err != nil {
			return err
		}
		createdKeys, err = s.media.CloneReportImages(tx, source.ID, draft.ID, actor.ID)
		if err != nil {
			return err
		}
		return s.finishDraftDuplicate(tx, actor, &draft, source)
	})
	if err != nil {
		return domain.Report{}, err
	}
	committed = true
	return draft, nil
}

func (s *Service) locationForDuplicate(ctx context.Context, original domain.Location) (domain.Location, error) {
	location := original
	if location.ID != nil && s.locations != nil {
		active, err := s.locations.IsActiveLocation(ctx, *location.ID)
		if err != nil {
			return domain.Location{}, err
		}
		if !active {
			location.ID = nil
		}
	}
	return location, nil
}

func (s *Service) finishDraftDuplicate(ctx context.Context, actor identity.User, draft *domain.Report, source domain.Report) error {
	if err := s.loadImages(ctx, draft); err != nil {
		return err
	}
	return s.recordReportAudit(ctx, actor, draft.ID, "DUPLICATE_DRAFT", map[string]any{
		"sourceReportId": source.ID, "sourceStatus": source.Status, "clonedImageCount": len(draft.Images),
	})
}
