# Go API ↔ Python AI Gateway Integration Guide (`/v1/triage`)

> **Canonical Schema:** Full OpenAPI 3.1.0 request/response schemas live in [contracts/ai-triage.v1.yaml](ai-triage.v1.yaml) (`v1.4.0`). This guide defines the operational integration rules, authentication, timeout budgets, backend matching split, revision freshness, and failure fallback semantics between `apps/api` and `apps/ai` (`ku_spot_ai`).

The AI Gateway is strictly **stateless** and acts solely as a **Decision Support System** (`BR-GEN-007`, `BR-AI-001`..`020`).

---

## 1. Operational Constraints & Authentication

* **Internal Network Only:** Exposed inside Docker Compose at `http://ai:8000` (`AI_BASE_URL`); never exposed directly to browser clients.
* **Authentication (`X-API-Key`):**
  * `GET /healthz` is always public for liveness/readiness checks.
  * All `POST /v1/triage/*` endpoints **fail closed by default** and require a configured `X-API-Key` header (`401 unauthorized_client` on missing/invalid key) unless local anonymous mode is explicitly enabled via `AI_ALLOW_ANONYMOUS=true`.
* **Payload Limits:** Up to 5 PNG/JPEG images per request, `≤ 10 MiB` per image and `≤ 15 MiB` aggregate decoded payload (magic bytes must match declared `mime_type`); exceeding gateway byte limits returns `413`.
* **Bounded Timeouts:**
  * `GET /healthz`: `2s` timeout (readiness check).
  * `POST /v1/triage/*`: bounded client timeout in `apps/api` (default `20s`, upstream provider call timeout `≤ 15s`).
* **Failure Fallback (`BR-GEN-008`, `BR-AI-020`):** Any non-200 response (`401`, `413`, `422`, `503`), malformed JSON, schema mismatch, or timeout is handled per workflow without blocking or rolling back human operations:
  * **Report Triage (`POST /v1/triage/analyze`):** `apps/api` records `ai_analysis_runs(status = 'FAILED', error_message = ...)` and leaves the Report in `PENDING_REVIEW` so Reviewers can triage manually.
  * **Ticket Re-evaluation (`POST /v1/triage/summarize-ticket` / `POST /v1/triage/embed-ticket`):** `apps/api` records `ticket_ai_reevaluations(status = 'FAILED', error_message = ...)` while preserving the already-`CONFIRMED` Report and existing Ticket data untouched (never rolling back confirmation).
  * **Optional Rephrase (`POST /v1/triage/rephrase`):** Non-blocking; UI keeps the user's original text untouched on failure.

---

## 2. Implemented Endpoints (Mirrored from `contracts/ai-triage.v1.yaml`)

| Method & Path | Auth | Purpose & Backend Integration Role |
| --- | --- | --- |
| `GET /healthz` | Public | Liveness probe (`200 {"status": "ok"}`). Establishes process availability only; never calls paid upstream LLM inference. |
| `POST /v1/triage/rephrase` | `X-API-Key` | Optional clarity/tone rephrasing of user-authored report title and description without inventing facts (accepts optional allowlisted `model` override). |
| `POST /v1/triage/analyze` | `X-API-Key` | Core Report Triage (`UC-AI-001`, `UC-AI-002`). Returns advisory category classification + confidence, deterministic severity assessment (`CRITICAL`/`HIGH`/`MEDIUM`/`LOW` from rounded `risk_score`), optional multi-department recommendations (`BR-AI-010`, `BR-TKT-011`), extracted keywords, and a unit-length semantic **report embedding vector** (accepts optional allowlisted `model` override for LLM generation; embedding model remains fixed). |
| `POST /v1/triage/summarize-ticket` | `X-API-Key` | Multi-report Ticket synthesis (`UC-AI-003`). Combines all Confirmed Reports in a Ticket to propose updated `ticket_title`, `ticket_description`, optional canonical `classification` (when `categories` are provided), deterministic 4-factor ticket-level `severity` (with optional `safety_override`, `BR-AI-013`), optional multi-department recommendations (`BR-AI-010`), keywords, and weighted-blend **ticket embedding vector** (`0.6 * summary_vector + 0.4 * centroid(report_embeddings)`). Accepts optional allowlisted `model` override for LLM synthesis. |
| `POST /v1/triage/merge-tickets` | `X-API-Key` | Two-ticket merge synthesis. Combines key details of `target_ticket` and `source_ticket` to propose a merged `ticket_title`, `ticket_description`, optional canonical `classification` (when `categories` are provided), deterministic 4-factor ticket-level `severity` (`BR-AI-013`), optional multi-department recommendations (`BR-AI-010`), and `keywords` (returning `null` / `[]` when unrequested or empty so the backend keeps existing ticket data). Does not compute an embedding; the backend updates the vector separately. Accepts optional allowlisted `model` override. |
| `POST /v1/triage/embed-ticket` | `X-API-Key` | Embed-only weighted-blend ticket vector (no LLM call) invoked asynchronously by `apps/api` into `ticket_embeddings` on `confirm-new` or `confirm-existing`, or when a Reviewer manually edits final Ticket text without full LLM synthesis. |

---

## 3. Division of Responsibility: Duplicate Matching (`BR-AI-001`..`006`)

* **`apps/ai` computes representations & advisory fields:** Multimodal classification, deterministic severity, keywords, and unit-length embedding vectors (keeping the gateway domain-agnostic and stateless).
* **`apps/api` computes duplicate matching strictly against Active Tickets (`BR-AI-002`, [ADR 0005](../docs/decisions/0005-ai-triage-and-similarity.md)):**
  1. Maintains weighted-blend Active Ticket vectors and aggregated keywords in `ticket_embeddings` asynchronously after commit via `POST /v1/triage/embed-ticket`.
  2. Queries PostgreSQL for **Active Tickets only** (`status IN ('CONFIRMED', 'IN_PROGRESS', 'WAITING_INFORMATION')`) joined with `ticket_embeddings` — Final Tickets (`RESOLVED`) are never eligible as matching candidates.
  3. Computes a 3-signal hybrid score (`0–100%`, no recency factor): `0.45 * rescaled_cosine + 0.40 * keyword_overlap + 0.15 * location_proximity` where `rescaled_cosine = clamp((cosine_similarity - 0.70) / 0.30, 0, 1)`, retaining up to the top 3 candidates scoring `>= 40.0%` (`CandidateMinScore`) and setting `match_decision = 'MATCHED'` at `>= 65.0%` (`MatchedThreshold`) or `'NO_MATCH'` otherwise.
  4. Dynamically calculates matches in memory (zero AI gateway calls) against current `ticket_embeddings` strictly on-demand whenever a Reviewer inspects a specific Report (`GET /api/v1/reviewer/queue?reportNumber=...`) or confirms it (`BR-AUD-005`), keeping `ai_analysis_runs` purely focused on persistent AI model representations without storing transient matching candidate state.

---

## 4. Ticket Re-evaluation Freshness Invariants (`UC-AI-003`)

* Each automatic re-evaluation triggered by `UC-REV-002`, `UC-REV-009`, or `UC-REV-010` is pinned to `tickets.reevaluation_revision` (`ticket_ai_reevaluations.ticket_revision`), and prior unreviewed runs are marked `is_outdated = true` under `SELECT ... FOR UPDATE` on `tickets`.
* `apps/api` updates only the triggered `reevalId` row (`status = 'COMPLETED'` or `'FAILED'`), never mutating live Ticket fields without Reviewer approval (`BR-AI-015`) and never allowing slower earlier runs to supersede newer revisions (`409 STALE_REEVALUATION` on stale apply).
* Severity suggestions MUST be grounded in physical hazard/impact rubric signals — never upgraded solely because linked Report count increased (`BR-AI-013`).

---

## 5. Error Response Format (`401` / `413` / `422` / `503`)

As defined by `ErrorResponse` in [contracts/ai-triage.v1.yaml](ai-triage.v1.yaml):

```json
{
  "error": {
    "code": "provider_timeout",
    "message": "AI provider request timed out",
    "details": []
  }
}
```

### Split preview

For UC-REV-010, API sends the selected Confirmed Reports, active candidate Categories and Departments, and `include_embedding: false` to `/v1/triage/summarize-ticket`. A valid selection over the gateway’s 50-Report limit uses the manual fallback.

## Campus context

Rephrase, analyze, summarize-ticket, and merge-tickets accept an optional `campus_name` in the incident language. When the API supplies department candidates, it supplies active candidates from the incident campus alone. Rephrase may carry that same department context. Omitting campus context preserves legacy request behavior.
