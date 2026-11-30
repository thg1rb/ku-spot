package application

import (
	"context"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

const (
	maxTicketEmbedTitleRunes = 200
	maxTicketEmbedDescRunes  = 4000
	defaultSummaryWeight     = 0.6
	defaultReportsWeight     = 0.4
)

type TicketEmbedding struct {
	TicketID  string
	Embedding report.Embedding
	Keywords  []string
	UpdatedAt time.Time
}

type TicketEmbeddingIdentity struct {
	Model       string
	Dimensions  int
	TextVersion string
}

type TicketEmbeddingInput struct {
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
	if input.Title == "" || input.Summary == "" {
		return
	}
	embedCtx, cancelEmbed := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer cancelEmbed()
	emb, err := u.embedder.EmbedTicket(embedCtx, input, defaultSummaryWeight, defaultReportsWeight)
	if err != nil {
		slog.Warn("ticket embedding generation failed", "ticket_id", ticketID, "error", apperror.Diagnostic(err))
		return
	}
	if emb.Model == "" || emb.Dimensions <= 0 || len(emb.Values) != emb.Dimensions {
		slog.Warn("invalid ticket embedding returned by AI gateway", "ticket_id", ticketID)
		return
	}
	saveCtx, cancelSave := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancelSave()
	if err := u.store.UpsertEmbedding(saveCtx, TicketEmbedding{
		TicketID:  ticketID,
		Embedding: emb,
		Keywords:  input.Keywords,
		UpdatedAt: u.now().UTC(),
	}); err != nil {
		slog.Warn("persist ticket embedding failed", "ticket_id", ticketID, "error", apperror.Diagnostic(err))
	}
}

func truncateRunes(value string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(value) <= maxRunes {
		return value
	}
	return string([]rune(value)[:maxRunes])
}
