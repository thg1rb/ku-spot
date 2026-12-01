# 0008: Reporter-authored Report Title

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Under Requirement Freeze 1 (`BR-RPT-007`, `BR-AI-011`), Reporters submitted only a free-text `description` while AI generated a concise `ai_generated_title`. However, the implemented AI Triage Gateway contract (`contracts/ai-triage.v1.yaml` `v1.3.0`) requires both a concise user-authored `title` (`1–200` characters) and `description` on `POST /v1/triage/analyze` and `POST /v1/triage/rephrase`. Collecting a short title directly from the Reporter also improves readability in My Reports, draft lists, and manual Reviewer triage when AI is unavailable (`BR-AI-020`).

## Decision

Add a dedicated `title` field on `reports` (`text NOT NULL DEFAULT ''`, max `200` characters) authored by the Reporter:

- **Validation:** `title` is **mandatory** (`1–200` trimmed non-whitespace characters, no NUL bytes) on direct submission (`POST /api/v1/reports`), draft submission (`POST /api/v1/reports/:id/submit`), and pending edit (`PATCH /api/v1/reports/:id`). It remains optional (may be empty `""`) while saving or updating a `DRAFT`.
- **Coexistence with `ai_generated_title`:** Retain nullable `reports.ai_generated_title` for optional AI-rephrased/suggested titles or Reviewer overrides during confirmation. Reporter-authored `title` is preserved intact and passed directly to `apps/ai` (`ReportItemInput.title`). See [ADR 0012](0012-retire-confirmed-report-correction.md) for Confirmed Report immutability.
- **Search & Display:** `GET /api/v1/my-reports?q=...` searches across `title` as well as `ai_generated_title`, `description`, `report_number`, and location text. UI report cards display `aiGeneratedTitle` when verified/reviewed (where present), falling back to Reporter-authored `title`, then `description`.

## Consequences

- `apps/api` includes `reports.title` (with length and non-draft `CHECK` constraints) in the `reports` schema migration, enforces `title` in domain validation and HTTP handlers, and documents it in `apps/api/docs/openapi-v1.yaml`.
- `apps/web` adds a `หัวข้อรายงาน` input field (`maxLength={200}`) to `ReportForm` and updates validation, typed API requests, checklist readiness, and list display.
- Phase 5 AI Triage integration can pass `report.Title` and `report.Description` directly to `POST /v1/triage/analyze` without synthesizing a placeholder title on the Go backend.
