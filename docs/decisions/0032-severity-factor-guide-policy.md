# 0032: Replace Overall Severity Rubric with Per-Factor Scoring Guide in AI Policy

- **Status:** Accepted
- **Date:** 2026-12-15

## Context
Under ADR 0027 and ADR 0028, AI never predicts a final severity label (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`) directly; instead, the LLM scores four objective risk factors (`safety_risk`, `operational_impact`, `affected_scope`, `urgency`) on a `0–3` scale, and deterministic weighted scoring computes `risk_score` and `level`. Having Admins customize an overall `LOW`–`CRITICAL` `severity_rubric` in `ai_triage_policies` did not align with the 4-factor scoring guide (`CAMPUS_SEVERITY_FACTOR_GUIDE`) that the LLM actually uses to assign `0–3` scores.

## Decision
Replace `severity_rubric` (`rubric_low`, `rubric_medium`, `rubric_high`, `rubric_critical`) with a per-factor `0–3` scoring guide (`factorGuide` / `severity_factor_guide` / `ai_triage_policies.factor_guide` JSONB):
1. **AI Gateway (`contracts/ai-triage.v1.yaml`, `apps/ai`):** Replace `severity_rubric` with `severity_factor_guide` (`safety_risk`, `operational_impact`, `affected_scope`, `urgency`, each mapping `"0"`..`"3"` to optional descriptions `<= 400` chars). Merge non-empty overrides onto the base domain factor guide (`CAMPUS_SEVERITY_FACTOR_GUIDE` or `GENERIC_SEVERITY_FACTOR_GUIDE`) and remove `severity_rubric_context` from LLM prompts.
2. **Go API & PostgreSQL (`apps/api`):** Add a Goose migration replacing `rubric_low/medium/high/critical` with `factor_guide JSONB NULL` on `ai_triage_policies`, and update `SeverityPolicy`, `aipolicy`, AI adapter/client payloads, and `apps/api/docs/openapi-v1.yaml`.
3. **Web (`apps/web`):** Replace the 4-level `AIPolicyRubricSection` editor with a 4-factor × 4-score (`0–3`) factor guide editor in the Admin AI Policy panel.

## Consequences
- Admin customizations directly govern the exact `0–3` criteria the LLM uses during report triage, ticket re-evaluation, and ticket merge.
- Existing `rubric_*` columns are dropped cleanly via migration; partial or empty `factorGuide` configurations automatically fall back to the built-in campus defaults.
