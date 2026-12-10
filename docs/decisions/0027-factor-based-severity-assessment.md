# ADR 0027 — Factor-Based Severity Assessment

**Status** Accepted

## Context

Reviewers could choose a severity level directly, while AI already computed its recommendation from four standardized campus risk factors. A shared rubric gives Reviewers consistent descriptive criteria across confirmation, metadata editing, merge, split, and re-evaluation.

## Decision

Reviewers verify safety risk, operational impact, affected scope, and urgency using four Thai descriptive levels per factor. AI may pre-fill the factors. Manual decisions remain available during AI outages. The Go API computes the authoritative severity; the TypeScript preview and Python AI advisory scorer use the same rubric.

Campus Default uses max-scaled normalized weights of 0.40, 0.25, 0.20, and 0.15. The weighted score is rounded to four decimal places using half-even rounding before comparison to 0.80 (MEDIUM), 1.60 (HIGH), and 2.35 (CRITICAL). Maximum safety risk forces CRITICAL when the policy enables the override.

Each Ticket stores the verified factors, score, override result, and effective policy in a non-null snapshot. Each explicit severity decision replaces the active Ticket’s snapshot atomically. Confirming into an existing Ticket records the reviewed assessment in the confirmation audit and preserves the Ticket snapshot. Resolved Tickets retain the snapshot from their last decision.

## Consequences

Reviewer and assigned Department Ticket workspaces can show factors and score. Public views continue to show the computed badge only. Completed Ticket re-evaluation rows always contain advisory factor details. Migration `20261210075449_factor_based_severity_assessment.sql` supports upgrades on populated databases. It backfills existing Tickets and completed re-evaluations deterministically from their stored severity levels using Campus Default before enforcing the `NOT NULL` and `CHECK` constraints. Admin scoring configuration is deferred.
