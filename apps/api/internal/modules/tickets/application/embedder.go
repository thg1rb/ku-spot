package application

import (
	"context"
	"log/slog"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const (
	maxTicketEmbedTitleRunes = 200
	maxTicketEmbedDescRunes  = 4000
	maxTicketEmbedLocRunes   = 200
	maxTicketEmbedCatRunes   = 120
	defaultSummaryWeight     = 0.6
	defaultReportsWeight     = 0.4
)

type TicketEmbedding struct {
	TicketRevision int
	TicketID       string
	Embedding      report.Embedding
	Keywords       []string
	UpdatedAt      time.Time
}

type TicketEmbeddingIdentity struct {
	Model       string
	Dimensions  int
	TextVersion string
}

type TicketEmbeddingInput struct {
	TicketRevision      int
	TicketID            string
	Title               string
	Summary             string
	LocationName        string
	CategoryName        string
	ReportEmbeddings    [][]float64
	ReportEmbeddingMeta *TicketEmbeddingIdentity
	Keywords            []string
}

type TicketEmbedder interface {
	EmbedTicket(ctx context.Context, input TicketEmbeddingInput, summaryWeight, reportsWeight float64) (report.Embedding, error)
}

type EmbeddingStore interface {
	EmbeddingInput(ctx context.Context, ticketID string) (TicketEmbeddingInput, bool, error)
	UpsertEmbedding(ctx context.Context, emb TicketEmbedding) error
}

// EmbeddingUpdater asynchronously computes and stores weighted-blend vectors for Active Tickets.
type EmbeddingUpdater struct {
	store    EmbeddingStore
	embedder TicketEmbedder
	now      func() time.Time
}

func NewEmbeddingUpdater(store EmbeddingStore, embedder TicketEmbedder, now func() time.Time) *EmbeddingUpdater {
	return &EmbeddingUpdater{store: store, embedder: embedder, now: now}
}

// OnTicketEmbeddingChanged satisfies review.TicketEmbedHook and never returns errors to callers.
func (u *EmbeddingUpdater) OnTicketEmbeddingChanged(ctx context.Context, ticketID string) {
	if u == nil || u.store == nil || u.embedder == nil || ticketID == "" {
		return
	}
	snapshotAt := u.now().UTC()
	input, active, err := u.store.EmbeddingInput(ctx, ticketID)
	if err != nil {
		slog.Warn("load ticket embedding input failed", "ticket_id", ticketID, "error", apperror.Diagnostic(err))
		return
	}
	if !active {
		return
	}
	input.Title = truncateRunes(strings.TrimSpace(input.Title), maxTicketEmbedTitleRunes)
	input.Summary = truncateRunes(strings.TrimSpace(input.Summary), maxTicketEmbedDescRunes)
	input.LocationName = truncateRunes(strings.TrimSpace(input.LocationName), maxTicketEmbedLocRunes)
	input.CategoryName = truncateRunes(strings.TrimSpace(input.CategoryName), maxTicketEmbedCatRunes)
	if input.Title == "" || input.Summary == "" {
		return
	}
	embedCtx, cancelEmbed := context.WithTimeout(ctx, 15*time.Second)
	defer cancelEmbed()
	emb, err := u.embedder.EmbedTicket(embedCtx, input, defaultSummaryWeight, defaultReportsWeight)
	if err != nil && len(input.ReportEmbeddings) > 0 {
		slog.Warn("blended ticket embedding failed; retrying summary-only embedding", "ticket_id", ticketID, "error", apperror.Diagnostic(err))
		fallbackInput := input
		fallbackInput.ReportEmbeddings = nil
		fallbackInput.ReportEmbeddingMeta = nil
		emb, err = u.embedder.EmbedTicket(embedCtx, fallbackInput, 1.0, 0.0)
	}
	if err != nil {
		slog.Warn("ticket embedding generation failed", "ticket_id", ticketID, "error", apperror.Diagnostic(err))
		return
	}
	sanitized := sanitizeEmbedding(&emb)
	if sanitized == nil {
		slog.Warn("invalid ticket embedding returned by AI gateway", "ticket_id", ticketID)
		return
	}
	saveCtx, cancelSave := context.WithTimeout(ctx, 3*time.Second)
	defer cancelSave()
	if err := u.store.UpsertEmbedding(saveCtx, TicketEmbedding{
		TicketID:       ticketID,
		TicketRevision: input.TicketRevision,
		Embedding:      *sanitized,
		Keywords:       input.Keywords,
		UpdatedAt:      snapshotAt,
	}); err != nil {
		slog.Warn("persist ticket embedding failed", "ticket_id", ticketID, "error", apperror.Diagnostic(err))
	}
}

func sanitizeEmbedding(emb *report.Embedding) *report.Embedding {
	if emb == nil {
		return nil
	}
	model := strings.TrimSpace(emb.Model)
	textVersion := strings.TrimSpace(emb.TextVersion)
	if model == "" || textVersion == "" || emb.Dimensions <= 0 || emb.Dimensions > 32767 || len(emb.Values) != emb.Dimensions {
		return nil
	}
	for _, v := range emb.Values {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return nil
		}
	}
	return &report.Embedding{
		Model:       model,
		Dimensions:  emb.Dimensions,
		TextVersion: textVersion,
		Values:      emb.Values,
	}
}

func truncateRunes(value string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(value) <= maxRunes {
		return value
	}
	return string([]rune(value)[:maxRunes])
}
