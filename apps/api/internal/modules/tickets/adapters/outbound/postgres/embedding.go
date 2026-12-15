package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	app "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"gorm.io/gorm"
)

func (r *Repository) EmbeddingInput(ctx context.Context, ticketID string) (app.TicketEmbeddingInput, bool, error) {
	var input app.TicketEmbeddingInput
	var active bool
	err := r.db.Snapshot(ctx, func(snapshot context.Context) error {
		var err error
		input, active, err = r.loadEmbeddingInput(snapshot, ticketID)
		return err
	})
	return input, active, err
}

func (r *Repository) loadEmbeddingInput(ctx context.Context, ticketID string) (app.TicketEmbeddingInput, bool, error) {
	var tRow struct {
		ID, Title, Summary, CategoryName string
		LocationName                     *string
		Status                           domain.TicketStatus
		ReevaluationRevision             int
	}
	err := r.db.DB(ctx).Table("tickets t").
		Select("t.id, t.title, t.summary, t.location_name, c.name AS category_name, t.status, t.reevaluation_revision").
		Joins("JOIN categories c ON c.id = t.category_id").
		Where("t.id = ?", ticketID).
		Take(&tRow).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return app.TicketEmbeddingInput{}, false, nil
	}
	if err != nil {
		return app.TicketEmbeddingInput{}, false, err
	}
	if !domain.IsActive(tRow.Status) {
		return app.TicketEmbeddingInput{}, false, nil
	}

	runRows, err := r.embeddingRunRows(ctx, ticketID)
	if err != nil {
		return app.TicketEmbeddingInput{}, false, err
	}

	locName := ""
	if tRow.LocationName != nil {
		locName = *tRow.LocationName
	}
	out := app.TicketEmbeddingInput{
		TicketID:       tRow.ID,
		TicketRevision: tRow.ReevaluationRevision,
		Title:          tRow.Title,
		Summary:        tRow.Summary,
		LocationName:   locName,
		CategoryName:   tRow.CategoryName,
		Keywords:       []string{},
	}
	appendReportEmbeddings(&out, runRows)
	return out, true, nil
}

type embeddingRunRow struct {
	EmbeddingModel       *string
	EmbeddingDimensions  *int
	EmbeddingTextVersion *string
	EmbeddingValues      []byte
	Keywords             []byte
}

func (r *Repository) embeddingRunRows(ctx context.Context, ticketID string) ([]embeddingRunRow, error) {
	var runRows []embeddingRunRow
	err := r.db.DB(ctx).Raw(`
		SELECT sub.embedding_model, sub.embedding_dimensions, sub.embedding_text_version,
		       sub.embedding_values, sub.keywords
		FROM (
			SELECT DISTINCT ON (r.id)
				ar.embedding_model,
				ar.embedding_dimensions,
				ar.embedding_text_version,
				to_json(ar.embedding_values) AS embedding_values,
				to_json(ar.keywords) AS keywords,
				ar.created_at
			FROM reports r
			JOIN ai_analysis_runs ar ON ar.report_id = r.id
			WHERE r.ticket_id = ?
				AND r.status = 'CONFIRMED'
				AND ar.status = 'COMPLETED'
				AND NOT ar.is_outdated
			ORDER BY r.id, ar.report_version DESC, ar.created_at DESC, ar.id DESC
		) sub
		ORDER BY sub.created_at DESC
	`, ticketID).Scan(&runRows).Error
	return runRows, err
}

func appendReportEmbeddings(out *app.TicketEmbeddingInput, runRows []embeddingRunRow) {
	seenKW := make(map[string]struct{})
	const maxReportVectors = 50
	for _, row := range runRows {
		out.Keywords = appendEmbeddingKeywords(out.Keywords, row.Keywords, seenKW)
		if len(out.ReportEmbeddings) >= maxReportVectors {
			continue
		}
		meta, vec, ok := row.vector()
		if !ok {
			continue
		}
		if out.ReportEmbeddingMeta == nil {
			out.ReportEmbeddingMeta = &meta
		} else if *out.ReportEmbeddingMeta != meta {
			continue
		}
		out.ReportEmbeddings = append(out.ReportEmbeddings, vec)
	}
}

func appendEmbeddingKeywords(keywords []string, raw []byte, seenKW map[string]struct{}) []string {
	if len(raw) == 0 || string(raw) == "null" {
		return keywords
	}
	var kws []string
	if err := json.Unmarshal(raw, &kws); err != nil {
		return keywords
	}
	for _, kw := range kws {
		kw = strings.TrimSpace(kw)
		if kw == "" {
			continue
		}
		lower := strings.ToLower(kw)
		if _, dup := seenKW[lower]; dup {
			continue
		}
		seenKW[lower] = struct{}{}
		keywords = append(keywords, kw)
	}
	return keywords
}

func (row embeddingRunRow) vector() (app.TicketEmbeddingIdentity, []float64, bool) {
	if row.EmbeddingModel == nil || row.EmbeddingDimensions == nil || row.EmbeddingTextVersion == nil ||
		len(row.EmbeddingValues) == 0 || string(row.EmbeddingValues) == "null" {
		return app.TicketEmbeddingIdentity{}, nil, false
	}
	var vec []float64
	if err := json.Unmarshal(row.EmbeddingValues, &vec); err != nil || len(vec) != *row.EmbeddingDimensions {
		return app.TicketEmbeddingIdentity{}, nil, false
	}
	meta := app.TicketEmbeddingIdentity{
		Model:       *row.EmbeddingModel,
		Dimensions:  *row.EmbeddingDimensions,
		TextVersion: *row.EmbeddingTextVersion,
	}
	return meta, vec, true
}

func (r *Repository) UpsertEmbedding(ctx context.Context, emb app.TicketEmbedding) error {
	kws := emb.Keywords
	if kws == nil {
		kws = []string{}
	}
	kwJSON, err := json.Marshal(kws)
	if err != nil {
		return err
	}
	// Lock the parent through the upsert so an older AI response cannot overwrite a newer membership snapshot.
	return r.db.DB(ctx).Exec(`
		INSERT INTO ticket_embeddings (
			ticket_id, embedding_model, embedding_dimensions, embedding_text_version,
			embedding_values, keywords, updated_at
		)
		SELECT t.id, ?, ?, ?, ?::double precision[],
		       ARRAY(SELECT jsonb_array_elements_text(?::jsonb)), ?
		FROM tickets t
		WHERE t.id = ? AND t.reevaluation_revision = ?
		  AND t.status IN ('CONFIRMED', 'IN_PROGRESS', 'WAITING_INFORMATION')
		FOR SHARE
		ON CONFLICT (ticket_id) DO UPDATE SET
			embedding_model = EXCLUDED.embedding_model,
			embedding_dimensions = EXCLUDED.embedding_dimensions,
			embedding_text_version = EXCLUDED.embedding_text_version,
			embedding_values = EXCLUDED.embedding_values,
			keywords = EXCLUDED.keywords,
			updated_at = EXCLUDED.updated_at
		WHERE ticket_embeddings.updated_at <= EXCLUDED.updated_at
	`,
		emb.Embedding.Model,
		emb.Embedding.Dimensions,
		emb.Embedding.TextVersion,
		database.FormatFloat64Array(emb.Embedding.Values),
		string(kwJSON),
		emb.UpdatedAt,
		emb.TicketID,
		emb.TicketRevision,
	).Error
}

func (r *Repository) ListActiveMatchCandidates(ctx context.Context, campusID string) ([]report.ActiveTicketCandidate, error) {
	var rows []struct {
		ID                   string
		Title                string
		Summary              string
		LocationID           *string
		Lat                  *float64
		Lng                  *float64
		EmbeddingModel       *string
		EmbeddingDimensions  *int
		EmbeddingTextVersion *string
		EmbeddingValues      []byte
		Keywords             []byte
	}
	err := r.db.DB(ctx).Raw(`
		SELECT
			t.id, t.title, t.summary, t.location_id, t.lat, t.lng,
			te.embedding_model, te.embedding_dimensions, te.embedding_text_version,
			to_json(te.embedding_values) AS embedding_values,
			to_json(te.keywords) AS keywords
		FROM tickets t
		LEFT JOIN ticket_embeddings te ON te.ticket_id = t.id
		WHERE t.campus_id = NULLIF(?, '')::uuid AND t.status IN ('CONFIRMED', 'IN_PROGRESS', 'WAITING_INFORMATION')
		ORDER BY t.confirmed_at DESC, t.id DESC
		LIMIT 500
	`, campusID).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	candidates := make([]report.ActiveTicketCandidate, 0, len(rows))
	for _, row := range rows {
		cand := report.ActiveTicketCandidate{
			ID:         row.ID,
			Title:      row.Title,
			Summary:    row.Summary,
			LocationID: row.LocationID,
			Lat:        row.Lat,
			Lng:        row.Lng,
		}
		if len(row.Keywords) > 0 && string(row.Keywords) != "null" {
			if err := json.Unmarshal(row.Keywords, &cand.Keywords); err != nil {
				slog.Warn("unmarshal active ticket keywords", "ticket_id", row.ID, "error", apperror.Diagnostic(err))
			}
		}
		if row.EmbeddingModel != nil && row.EmbeddingDimensions != nil && row.EmbeddingTextVersion != nil &&
			len(row.EmbeddingValues) > 0 && string(row.EmbeddingValues) != "null" {
			var values []float64
			if err := json.Unmarshal(row.EmbeddingValues, &values); err == nil && len(values) == *row.EmbeddingDimensions {
				cand.Embedding = &report.Embedding{
					Model:       *row.EmbeddingModel,
					Dimensions:  *row.EmbeddingDimensions,
					TextVersion: *row.EmbeddingTextVersion,
					Values:      values,
				}
			}
		}
		candidates = append(candidates, cand)
	}
	return candidates, nil
}
