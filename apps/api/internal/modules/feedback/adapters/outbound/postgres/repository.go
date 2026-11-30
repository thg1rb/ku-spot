package postgres

import (
	"context"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/domain"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type Repository struct {
	*tickets.Repository
	*database.Connection
}

type submissionRow struct {
	ID, TicketID                                                   string
	SpeedRating, QualityRating, CommunicationRating, OverallRating int
	Comment                                                        *string
	CreatedAt, UpdatedAt                                           time.Time
}

func (r submissionRow) submission() domain.Submission {
	return domain.Submission{ID: r.ID, TicketID: r.TicketID, Comment: r.Comment, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		Ratings: domain.Ratings{Speed: r.SpeedRating, Quality: r.QualityRating, Communication: r.CommunicationRating, Overall: r.OverallRating}}
}

func (r Repository) Own(ctx context.Context, id, user string) (*domain.Submission, error) {
	var row submissionRow
	result := r.DB(ctx).Raw("SELECT * FROM feedback_submissions WHERE ticket_id=? AND reporter_id=?", id, user).Scan(&row)
	if result.Error != nil || result.RowsAffected == 0 {
		return nil, result.Error
	}
	submission := row.submission()
	return &submission, nil
}

func (r Repository) Upsert(ctx context.Context, id, user string, in domain.Input) (domain.Submission, error) {
	var row submissionRow
	err := r.DB(ctx).Raw(`INSERT INTO feedback_submissions
  (ticket_id,reporter_id,speed_rating,quality_rating,communication_rating,overall_rating,comment)
  VALUES (?,?,?,?,?,?,?) ON CONFLICT (ticket_id,reporter_id) DO UPDATE SET
  speed_rating=EXCLUDED.speed_rating,quality_rating=EXCLUDED.quality_rating,
  communication_rating=EXCLUDED.communication_rating,overall_rating=EXCLUDED.overall_rating,
  comment=EXCLUDED.comment,updated_at=clock_timestamp() RETURNING *`,
		id, user, in.Ratings.Speed, in.Ratings.Quality, in.Ratings.Communication, in.Ratings.Overall, in.Comment).Scan(&row).Error
	return row.submission(), err
}

func (r Repository) Aggregate(ctx context.Context, id string) (domain.Aggregate, error) {
	var row struct {
		Count   int64
		Average *float64
		domain.Dimensions
	}
	err := r.DB(ctx).Raw(`SELECT count(*) AS count,avg((speed_rating+quality_rating+communication_rating+overall_rating)/4.0) AS average,
 avg(speed_rating) AS speed,avg(quality_rating) AS quality,avg(communication_rating) AS communication,avg(overall_rating) AS overall
 FROM feedback_submissions WHERE ticket_id=?`, id).Scan(&row).Error
	return domain.Aggregate{Count: row.Count, Average: row.Average, Dimensions: row.Dimensions}, err
}
