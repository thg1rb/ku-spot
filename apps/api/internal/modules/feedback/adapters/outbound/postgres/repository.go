package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type Repository struct {
	*tickets.Repository
	*database.Connection
}

type submissionRow struct {
	ID, TicketID                                                               string
	SpeedSatisfied, QualitySatisfied, CommunicationSatisfied, OverallSatisfied bool
	Comment                                                                    *string
	CreatedAt, UpdatedAt                                                       time.Time
}

func (r submissionRow) submission(reasons domain.Reasons) domain.Submission {
	return domain.Submission{
		ID: r.ID, TicketID: r.TicketID, Comment: r.Comment, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		Ratings: domain.Ratings{
			Speed:         domain.VerdictFromSatisfied(r.SpeedSatisfied),
			Quality:       domain.VerdictFromSatisfied(r.QualitySatisfied),
			Communication: domain.VerdictFromSatisfied(r.CommunicationSatisfied),
			Overall:       domain.VerdictFromSatisfied(r.OverallSatisfied),
		},
		Reasons: reasons,
	}
}

type reasonRow struct {
	FeedbackID string
	Dimension  string
	ReasonCode string
}

const submissionColumns = "id,ticket_id,speed_satisfied,quality_satisfied,communication_satisfied,overall_satisfied,comment,created_at,updated_at"

func (r Repository) Own(ctx context.Context, id, user string) (*domain.Submission, error) {
	var row submissionRow
	result := r.DB(ctx).Raw("SELECT "+submissionColumns+" FROM feedback_submissions WHERE ticket_id=? AND reporter_id=?", id, user).Scan(&row)
	if result.Error != nil || result.RowsAffected == 0 {
		return nil, result.Error
	}
	rows := []reasonRow{}
	if err := r.DB(ctx).Table("feedback_dissatisfaction_reasons").Where("feedback_id=?", row.ID).Find(&rows).Error; err != nil {
		return nil, err
	}
	var reasons domain.Reasons
	for _, reason := range rows {
		switch reason.Dimension {
		case "speed":
			reasons.Speed = append(reasons.Speed, reason.ReasonCode)
		case "quality":
			reasons.Quality = append(reasons.Quality, reason.ReasonCode)
		case "communication":
			reasons.Communication = append(reasons.Communication, reason.ReasonCode)
		}
	}
	submission := row.submission(reasons.Normalized())
	return &submission, nil
}

func (r Repository) Create(ctx context.Context, id, user string, in domain.Input) (domain.Submission, error) {
	var row submissionRow
	db := r.DB(ctx)
	err := db.Raw(`INSERT INTO feedback_submissions
  (ticket_id,reporter_id,speed_satisfied,quality_satisfied,communication_satisfied,overall_satisfied,comment)
  VALUES (?,?,?,?,?,?,?) RETURNING `+submissionColumns,
		id,
		user,
		in.Ratings.Speed == domain.Satisfied,
		in.Ratings.Quality == domain.Satisfied,
		in.Ratings.Communication == domain.Satisfied,
		in.Ratings.Overall == domain.Satisfied,
		in.Comment,
	).Scan(&row).Error
	if err != nil {
		var violation *pgconn.PgError
		if errors.As(err, &violation) && violation.Code == "23505" &&
			violation.ConstraintName == "feedback_submissions_ticket_id_reporter_id_key" {
			return domain.Submission{}, domain.ErrAlreadySubmitted
		}
		return domain.Submission{}, err
	}
	rows := []reasonRow{}
	for dimension, codes := range map[string][]string{
		"speed": in.Reasons.Speed, "quality": in.Reasons.Quality, "communication": in.Reasons.Communication,
	} {
		for _, code := range codes {
			rows = append(rows, reasonRow{FeedbackID: row.ID, Dimension: dimension, ReasonCode: code})
		}
	}
	if len(rows) > 0 {
		if err := db.Table("feedback_dissatisfaction_reasons").Create(&rows).Error; err != nil {
			return domain.Submission{}, err
		}
	}
	return row.submission(in.Reasons), nil
}

func (r Repository) Aggregate(ctx context.Context, id string) (domain.Aggregate, error) {
	var row struct {
		Count, Speed, Quality, Communication, Overall int64
	}
	err := r.DB(ctx).Raw(`SELECT count(*) AS count,
 count(*) FILTER (WHERE speed_satisfied) AS speed,
 count(*) FILTER (WHERE quality_satisfied) AS quality,
 count(*) FILTER (WHERE communication_satisfied) AS communication,
 count(*) FILTER (WHERE overall_satisfied) AS overall
 FROM feedback_submissions WHERE ticket_id=?`, id).Scan(&row).Error
	dimensions := domain.Dimensions{
		Speed:         domain.NewDimensionAggregate(row.Count, row.Speed),
		Quality:       domain.NewDimensionAggregate(row.Count, row.Quality),
		Communication: domain.NewDimensionAggregate(row.Count, row.Communication),
		Overall:       domain.NewDimensionAggregate(row.Count, row.Overall),
	}
	return domain.Aggregate{
		Count: row.Count, SatisfiedCount: dimensions.Overall.SatisfiedCount,
		SatisfactionRate: dimensions.Overall.SatisfactionRate, Dimensions: dimensions,
	}, err
}
