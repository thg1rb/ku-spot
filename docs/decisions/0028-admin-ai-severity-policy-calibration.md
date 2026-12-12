# 0028: Admin AI Severity Policy Management and Impact Simulation

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
ADR 0027 introduced deterministic 4-factor severity scoring (`safety_risk`, `operational_impact`, `affected_scope`, `urgency`, each `0..3`) with `SeverityPolicy` (`weights`, `thresholds`, `safetyOverride`) defaulting to hardcoded values (`0.40/0.25/0.20/0.15`, `0.80/1.60/2.35`, `safetyOverride=true`). Administrators needed a safe way to adjust these campus-wide weights and thresholds without code changes, preview how a candidate policy would affect past confirmed Tickets, and roll back if needed.

## Decision
1. **Versioned Policy Storage (`ai_triage_policies`):**
   - Persist severity policies in PostgreSQL with an integer `version`, `is_active` boolean (partial unique index ensuring at most one active policy), `weights`, `thresholds`, `safety_override`, optional `note` and `metrics_snapshot`, plus `created_by` and `created_at`.
   - Seed version `1` with the existing ADR 0027 default policy so behavior is unchanged until an Administrator explicitly applies a new version.
2. **Deterministic Impact Simulation (Zero LLM Cost):**
   - `POST /api/v1/admin/ai-policies/simulate` runs a dry-run comparison against confirmed Tickets' pre-confirmation `ai_analysis_severity_details` in Go without calling `apps/ai` or Gemini, returning confusion matrices and sample prediction diffs.
3. **Human-in-the-Loop Rollout & Auditability:**
   - Policy updates require an exclusive `ADMINISTRATOR` calling `POST /api/v1/admin/ai-policies` (apply) or `POST /api/v1/admin/ai-policies/{id}/activate` (1-click rollback/activate).
   - Both mutations acquire a transaction-scoped advisory lock, enforce domain constraints (`sum(weights) > 0`, `0 <= weight <= 1_000_000`, `0 < medium < high < critical <= 3.0`), and record entries in `audit_logs` (`APPLY_AI_SEVERITY_POLICY`, `ACTIVATE_AI_SEVERITY_POLICY`).
4. **Live Triage & Review Integration:**
   - `apps/api` injects the active `SeverityPolicy` into `apps/ai` requests (`/v1/triage/analyze`, `/v1/triage/summarize-ticket`, `/v1/triage/merge-tickets`, split preview), into `review` factor-based severity computation, and exposes `GET /api/v1/reviewer/severity-policy` for Reviewer UI previews, while existing Tickets retain their immutable `severity_policy_snapshot` unless re-evaluated/updated by a Reviewer.

## Consequences
- Administrators can configure campus severity priorities with dry-run impact previews, full auditability, and 1-click rollback.
- `BR-GEN-007` (AI remains strictly Decision Support) and `BR-ROLE-002` (`ADMINISTRATOR` configures policy without operating on individual tickets) remain intact.
- Adds 4 Admin endpoints under `/api/v1/admin/ai-policies`, 1 Reviewer read endpoint `/api/v1/reviewer/severity-policy`, and 1 Goose migration.
