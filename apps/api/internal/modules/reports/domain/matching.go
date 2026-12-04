package domain

import (
	"math"
	"sort"
	"strings"
)

const (
	WeightRelevance      = 0.45
	WeightKeyword        = 0.40
	WeightLocation       = 0.15
	CosineBaseline       = 0.70
	MatchedThreshold     = 65.0
	CandidateMinScore    = 40.0
	MaxSimilarCandidates = 3
)

// ActiveTicketCandidate holds the read-only attributes of an Active Ticket needed
// to rank duplicate candidates for a Report (BR-AI-001..005).
type ActiveTicketCandidate struct {
	ID         string
	Title      string
	Summary    string
	LocationID *string
	Lat        *float64
	Lng        *float64
	Keywords   []string
	Embedding  *Embedding
}

// MatchOutcome is the deterministic matching result written onto AIAnalysisRun.
type MatchOutcome struct {
	Decision            AIMatchDecision
	CandidateTicketID   *string
	CandidateSimilarity *int
	SimilarCandidates   []SimilarCandidate
}

// MatchActiveTickets ranks Active Tickets against a Report using the 3-signal hybrid score:
// 0.45 * rescaled_cosine(relevance) + 0.40 * keyword_overlap + 0.15 * location_proximity.
func MatchActiveTickets(
	report Report,
	reportKeywords []string,
	reportEmbedding *Embedding,
	activeTickets []ActiveTicketCandidate,
) MatchOutcome {
	ranked := RankActiveTickets(report, reportKeywords, reportEmbedding, activeTickets, MaxSimilarCandidates)
	outcome := MatchOutcome{Decision: AINoMatch, SimilarCandidates: ranked}

	if len(ranked) > 0 && ranked[0].Similarity >= MatchedThreshold {
		topID := ranked[0].TicketID
		topScore := int(math.Round(ranked[0].Similarity))
		if topScore < 0 {
			topScore = 0
		}
		if topScore > 100 {
			topScore = 100
		}
		outcome.Decision = AIMatched
		outcome.CandidateTicketID = &topID
		outcome.CandidateSimilarity = &topScore
	}
	return outcome
}

// RankActiveTickets scores eligible Active Tickets and returns up to limit matches in rank order.
func RankActiveTickets(
	report Report,
	reportKeywords []string,
	reportEmbedding *Embedding,
	activeTickets []ActiveTicketCandidate,
	limit int,
) []SimilarCandidate {
	if limit <= 0 || len(activeTickets) == 0 {
		return []SimilarCandidate{}
	}

	reportText := strings.ToLower(strings.Join([]string{report.Title, report.Description, strings.Join(reportKeywords, " ")}, " "))
	normReportKW := normalizeKeywords(reportKeywords)

	ranked := make([]SimilarCandidate, 0, len(activeTickets))
	for _, cand := range activeTickets {
		relevance := RescaleCosineRelevance(CosineSimilarity(reportEmbedding, cand.Embedding))
		keyword := KeywordScore(normReportKW, reportText, cand.Keywords, cand.Title, cand.Summary)
		location := LocationScore(report.Location, cand.LocationID, cand.Lat, cand.Lng)

		raw := (WeightRelevance*relevance + WeightKeyword*keyword + WeightLocation*location) * 100
		if math.IsNaN(raw) || math.IsInf(raw, 0) {
			continue
		}
		if raw < 0 {
			raw = 0
		}
		if raw > 100 {
			raw = 100
		}
		score := math.Round(raw*10) / 10
		if score < CandidateMinScore {
			continue
		}
		ranked = append(ranked, SimilarCandidate{
			TicketID:   cand.ID,
			Similarity: score,
		})
	}

	sort.Slice(ranked, func(i, j int) bool {
		if ranked[i].Similarity != ranked[j].Similarity {
			return ranked[i].Similarity > ranked[j].Similarity
		}
		return ranked[i].TicketID < ranked[j].TicketID
	})

	if len(ranked) > limit {
		ranked = ranked[:limit]
	}
	return ranked
}

// RescaleCosineRelevance stretches embedding cosine similarity from [CosineBaseline, 1.0]
// into [0, 1] because dense campus issue embeddings cluster tightly above CosineBaseline.
func RescaleCosineRelevance(cos float64) float64 {
	if math.IsNaN(cos) || math.IsInf(cos, 0) || cos <= CosineBaseline {
		return 0
	}
	if cos >= 1 {
		return 1
	}
	return (cos - CosineBaseline) / (1 - CosineBaseline)
}

// Valid reports whether the embedding has usable model and dimension metadata.
func (e *Embedding) Valid() bool {
	return e != nil && strings.TrimSpace(e.Model) != "" &&
		e.Dimensions > 0 && len(e.Values) == e.Dimensions
}

// CosineSimilarity returns clamped cosine similarity in [0, 1] when both embeddings
// exist and share identical (Model, Dimensions, TextVersion).
func CosineSimilarity(a, b *Embedding) float64 {
	if !a.Valid() || !b.Valid() || a.Model != b.Model ||
		a.Dimensions != b.Dimensions || a.TextVersion != b.TextVersion {
		return 0
	}
	var dot, normA, normB float64
	for i := range a.Values {
		av, bv := a.Values[i], b.Values[i]
		if math.IsNaN(av) || math.IsInf(av, 0) || math.IsNaN(bv) || math.IsInf(bv, 0) {
			return 0
		}
		dot += av * bv
		normA += av * av
		normB += bv * bv
	}
	if normA <= 0 || normB <= 0 {
		return 0
	}
	cos := dot / (math.Sqrt(normA) * math.Sqrt(normB))
	if math.IsNaN(cos) || math.IsInf(cos, 0) || cos < 0 {
		return 0
	}
	if cos > 1 {
		return 1
	}
	return cos
}

// KeywordScore computes a Thai/English-friendly bidirectional keyword match score in [0, 1].
func KeywordScore(normReportKW []string, reportText string, ticketKeywords []string, ticketTitle, ticketSummary string) float64 {
	normTicketKW := normalizeKeywords(ticketKeywords)
	ticketText := strings.ToLower(strings.Join([]string{ticketTitle, ticketSummary, strings.Join(normTicketKW, " ")}, " "))

	hasForward := len(normReportKW) > 0
	hasBackward := len(normTicketKW) > 0
	if !hasForward && !hasBackward {
		return 0
	}

	var forward, backward float64
	if hasForward {
		hits := 0
		for _, kw := range normReportKW {
			if strings.Contains(ticketText, kw) {
				hits++
			}
		}
		forward = float64(hits) / float64(len(normReportKW))
	}
	if hasBackward {
		hits := 0
		for _, kw := range normTicketKW {
			if strings.Contains(reportText, kw) {
				hits++
			}
		}
		backward = float64(hits) / float64(len(normTicketKW))
	}
	if hasForward && hasBackward {
		return (forward + backward) / 2
	}
	if hasForward {
		return forward
	}
	return backward
}

// LocationScore computes spatial proximity in [0, 1] using Haversine distance and location ID.
func LocationScore(reportLoc Location, ticketLocID *string, ticketLat, ticketLng *float64) float64 {
	sameLoc := reportLoc.ID != nil && ticketLocID != nil && *reportLoc.ID != "" && *reportLoc.ID == *ticketLocID
	if reportLoc.Lat == nil || reportLoc.Lng == nil || ticketLat == nil || ticketLng == nil {
		if sameLoc {
			return 0.9
		}
		return 0
	}
	distance := haversineMeters(*reportLoc.Lat, *reportLoc.Lng, *ticketLat, *ticketLng)
	switch {
	case distance <= 50:
		return 1.0
	case sameLoc:
		return 0.9
	case distance <= 150:
		return 0.7
	case distance <= 300:
		return 0.3
	default:
		return 0
	}
}

func normalizeKeywords(keywords []string) []string {
	if len(keywords) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(keywords))
	out := make([]string, 0, len(keywords))
	for _, kw := range keywords {
		clean := strings.ToLower(strings.TrimSpace(kw))
		if clean == "" {
			continue
		}
		if _, dup := seen[clean]; dup {
			continue
		}
		seen[clean] = struct{}{}
		out = append(out, clean)
	}
	return out
}
