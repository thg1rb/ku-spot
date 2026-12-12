# 0028: Admin AI Severity Policy Calibration and Optimization

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
ADR 0027 introduced deterministic 4-factor severity scoring (`safety_risk`, `operational_impact`, `affected_scope`, `urgency`, each `0..3`) with `SeverityPolicy` (`weights`, `thresholds`, `safetyOverride`) defaulting to hardcoded values (`0.40/0.25/0.20/0.15`, `0.80/1.60/2.35`, `safetyOverride=true`). While each confirmed Ticket records its 4 factor scores and the Reviewer's final confirmed `severity`, Administrators had no way to evaluate how well those weights and thresholds align with Reviewer decisions, simulate candidate adjustments, or safely update the live policy.

## Decision
1. **Versioned Policy Storage (`ai_triage_policies`):**
   - Persist severity policies in PostgreSQL with an integer `version`, `is_active` boolean (partial unique index ensuring at most one active policy), `weights`, `thresholds`, `safety_override`, optional `note` and `metrics_snapshot`, plus `created_by` and `created_at`.
   - Seed version `1` with the existing ADR 0027 default policy so behavior is unchanged until an Administrator explicitly applies a new version.
2. **Deterministic Simulation & Go Auto-Optimizer (Zero LLM Cost):**
   - Because `ComputeSeverity` is deterministic over the persisted 4 integer factors (`0..3`), `apps/api` runs dry-run simulations (`POST /api/v1/admin/ai-policies/simulate`) and chronological 70/30 train/validation bounded search optimization (`POST /api/v1/admin/ai-policies/optimize`) directly in Go without calling `apps/ai` or Gemini.
   - Optimization maximizes safety-weighted accuracy (penalizing under-prediction of `CRITICAL` and `HIGH` tickets more heavily than over-prediction) over Reviewer-confirmed Tickets (requiring at least 10 confirmed tickets).
3. **Human-in-the-Loop Rollout & Auditability:**
   - Optimized values are never auto-applied; an exclusive `ADMINISTRATOR` must review simulation/validation metrics and explicitly call `POST /api/v1/admin/ai-policies` (apply) or `POST /api/v1/admin/ai-policies/{id}/activate` (rollback/activate).
   - Both mutations record entries in `admin_audit_logs` (`APPLY_AI_SEVERITY_POLICY`, `ACTIVATE_AI_SEVERITY_POLICY`) and enforce domain constraints (`sum(weights) > 0`, `0 < medium < high < critical <= 3.0`).
4. **Live Triage Integration:**
   - `apps/api` injects the active `SeverityPolicy` into `apps/ai` requests (`/v1/triage/analyze`, `/v1/triage/summarize-ticket`, `/v1/triage/merge-tickets`) and into `review` factor-based severity computation, while existing Tickets retain their immutable `severity_policy_snapshot` unless re-evaluated/updated by a Reviewer.

## Consequences
- Administrators gain data-driven calibration with before/after confusion matrices, train/validation metrics, and 1-click rollback.
- `BR-GEN-007` (AI remains strictly Decision Support) and `BR-ROLE-002` (`ADMINISTRATOR` configures policy without operating on individual tickets) remain intact.
- Adds 5 Admin endpoints under `/api/v1/admin/ai-policies` and 1 Goose migration.
