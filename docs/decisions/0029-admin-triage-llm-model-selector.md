# 0029: Admin Triage LLM Model Selector (Allowlisted Gemini Models)

- **Status:** Accepted
- **Date:** 2026-12-13

## Context
Administrators needed a safe way to switch the generative/vision Triage LLM model at runtime (e.g., between `gemini-3.5-flash-lite`, `gemini-3.5-flash`, and `gemini-3.5-pro`) for cost, latency, or quota resilience without redeploying containers. Letting an admin enter an arbitrary API URL introduces SSRF risks, protocol/schema mismatches, credential storage complexity, and embedding vector-space corruption if applied to `ticket_embeddings`.

## Decision
1. **Allowlisted Triage LLM Only (`Option 1`):**
   - `apps/ai` defines a server-side allowlist `AI_ALLOWED_MODELS` (defaulting to `gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.5-pro`, always including `GEMINI_MODEL`).
   - `RephraseRequest`, `TriageAnalyzeRequest`, `SummarizeTicketRequest`, and `MergeTicketsRequest` accept an optional `model` override, validated against `AI_ALLOWED_MODELS` (`422` on unknown model).
   - **Embeddings Remain Fixed:** `embed` and `embed-ticket` always use `GEMINI_EMBEDDING_MODEL` (`gemini-embedding-2`, 768 dimensions) so `ticket_embeddings` cosine similarity matching stays consistent across Active Tickets.
2. **Persistent Configuration & Auditability (`ai_model_settings`):**
   - `apps/api` persists the active `triage_model` in a singleton `ai_model_settings` table (Goose migration) with `updated_by` and `updated_at`, seeded with the default model.
   - `GET /api/v1/admin/ai-settings/model` and `PATCH /api/v1/admin/ai-settings/model` require an exclusive `ADMINISTRATOR` (`BR-ROLE-002`) and record `UPDATE_AI_MODEL_SETTING` in `audit_logs`.
   - `apps/api` injects the active `triage_model` into outbound `/v1/triage/*` requests (`rephrase`, `analyze`, `summarize-ticket`, `merge-tickets`).
3. **Admin UI Integration:**
   - Surface the Triage LLM Model selector card (dropdown of allowed models) inside `/admin/ai-tuning`, keeping the locked embedding model strictly internal and out of the UI.

## Consequences
- Zero SSRF risk and no external API keys stored in PostgreSQL or sent from the browser.
- Existing `ai_analysis_runs` and `ticket_ai_reevaluations` continue to record the exact `model` that produced each run.
- Adds `UC-ADM-006`, 2 Admin endpoints under `/api/v1/admin/ai-settings/model`, 1 Goose migration, and an optional `model` field in `contracts/ai-triage.v1.yaml`.
