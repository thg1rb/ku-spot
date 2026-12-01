# 0005: AI Triage, Ticket Embeddings, and Hybrid Similarity Matching

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

`apps/ai` is stateless and must never connect to PostgreSQL or hold campus Ticket state, while `apps/api` owns Active Ticket visibility (`CONFIRMED`, `IN_PROGRESS`, `WAITING_INFORMATION`) and Reviewer triage workflows. When a Report is submitted or edited, Reviewers need ranked duplicate-Ticket suggestions (`MATCHED` vs `NO_MATCH`) computed strictly against Active Tickets (never `RESOLVED`), hydrated cleanly in the Reviewer workspace without changing any domain invariants or blocking manual review on AI outages.

Earlier design notes listed recency alongside semantic, keyword, and geospatial signals. However, long-lived campus infrastructure issues (for example, recurring or slow-repair building/walkway defects) remain valid duplicate targets for as long as their Ticket stays Active, so penalizing older Active Tickets by age introduces false `NO_MATCH` splits.

## Decision

- **Dedicated `ticket_embeddings` projection:** Store one weighted-blend vector (`0.6 * summary_vector + 0.4 * centroid(report_embeddings)`) and aggregated `keywords` per Ticket in `ticket_embeddings` (`ticket_id` PK with `ON DELETE CASCADE` to `tickets`), populated asynchronously after commit via `POST /v1/triage/embed-ticket` whenever a Reviewer confirms a new Ticket or attaches a Report to an Existing Active Ticket (`review.Service` post-commit `TicketEmbedHook`, non-blocking on errors). See [ADR 0012](0012-retire-confirmed-report-correction.md) for the retired trigger.
- **3-signal deterministic backend matcher (no recency factor):** `apps/api` (`reports/domain/matching.go`) scores every Active Ticket (`status IN ('CONFIRMED', 'IN_PROGRESS', 'WAITING_INFORMATION')`, excluding `RESOLVED`) on a `0–100%` scale using:
  `score = (0.45 * RescaleCosineRelevance(CosineSimilarity) + 0.40 * KeywordScore + 0.15 * LocationScore) * 100`
  - `CosineSimilarity` is clamped to `[0, 1]` and requires matching `(embedding_model, embedding_dimensions, embedding_text_version)`.
  - `RescaleCosineRelevance` contrast-stretches cosine similarity from `[0.70, 1.00]` into `[0, 1]` (`clamp((cos - 0.70) / 0.30, 0, 1)`) so dense Thai campus issue embeddings do not falsely inflate unrelated pairs while keeping mid-band candidates visible.
  - `KeywordScore` computes bidirectional normalized substring overlap across Thai/English keywords and Ticket/Report titles & summaries.
  - `LocationScore` maps Haversine distance (`<= 50m -> 1.0`, same `location_id -> 0.9`, `<= 150m -> 0.7`, `<= 300m -> 0.3`, else `0.0`).
- **Thresholds & candidate cap:** Candidates scoring `< 40.0%` (`CandidateMinScore`) are excluded; up to the top 3 candidates (`MaxSimilarCandidates = 3`) are returned in `similar_candidates`. If the top candidate scores `>= 65.0%` (`MatchedThreshold`), `match_decision = 'MATCHED'` with `candidate_ticket_id` and rounded `candidate_similarity`; otherwise `match_decision = 'NO_MATCH'`.
- **Pure on-demand live matching on single-report open & confirm:** Matching is executed on-demand in memory by `review.Service` against current `ticket_embeddings` (Active Tickets only, zero AI gateway calls) whenever a Reviewer inspects a specific Report via `GET /api/v1/reviewer/queue?reportNumber=...` or confirms it (`BR-AUD-005` override checks). Transient matching candidate state is NOT persisted to `ai_analysis_runs`, keeping the database schema lean and preventing stale duplicate recommendations.
- **Batch hydration & Reviewer UI separation:** `GET /api/v1/reviewer/tickets` supports an optional `ids` query parameter (up to 10 comma-separated UUIDs; invalid UUIDs or `> 10` IDs return `400 INVALID_REQUEST`) so the Reviewer report screen hydrates `เรื่องที่ AI แนะนำ` separately from the searchable `เรื่องที่เปิดอยู่ทั้งหมด` list, defaults to `"existing"` on `MATCHED`, and falls back gracefully on `NO_MATCH`/`FAILED`.

## Consequences

- `apps/ai` remains stateless and domain-agnostic; `apps/api` owns all Active-only filtering and deterministic scoring.
- Removing the recency penalty prevents age bias against long-running Active campus Tickets while keeping the `0–100%` weights interpretable and testable.
- Ticket Re-evaluation LLM synthesis (`UC-AI-003` via `/v1/triage/summarize-ticket` and `ticket_ai_reevaluations`) remains a separate follow-up slice; until wired, `ticket_embeddings` keeps duplicate matching vectors fresh via `/v1/triage/embed-ticket`.
