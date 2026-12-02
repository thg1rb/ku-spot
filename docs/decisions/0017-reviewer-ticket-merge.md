# 0017: Reviewer Ticket Merge

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Reviewers occasionally encounter two separate Active Tickets (`CONFIRMED`, `IN_PROGRESS`, or `WAITING_INFORMATION`) that represent the same campus incident. `apps/ai` exposes `POST /v1/triage/merge-tickets` to synthesize advisory merged title, description, category, severity, department recommendations, and keywords from two Tickets. We need a contract-first Go API and Web workflow that respects Freeze 1 Ticket states, Separation of Duties, multi-department resolution, and non-blocking AI Decision Support.

## Decision

1. **Dedicated Reviewer Merge Workflow (`UC-REV-007`, `BR-REV-011`..`014`):**
   * Reviewers merge one Active **Source Ticket** into a different Active **Target Ticket** (`sourceTicketId != targetTicketId`) via `/reviewer/tickets/merge` (optionally prefilled with `?source=TKT-...` or `?target=TKT-...`).
   * **Two-Ticket Separation of Duties:** The Reviewer must not be a Confirmed Reporter of either the Source Ticket or the Target Ticket (`403 SEPARATION_OF_DUTIES_VIOLATION`).
2. **Advisory AI Merge Preview (`POST /api/v1/reviewer/tickets/merge/preview`):**
   * Synchronously proxies both Tickets' current metadata plus active Categories and Departments to `apps/ai` (`POST /v1/triage/merge-tickets`) and returns advisory suggestions without mutating database state.
   * AI outages, timeouts, or errors return `503 SERVICE_UNAVAILABLE`; the Web UI surfaces a non-blocking fallback banner so Reviewers can always edit fields manually and complete the merge (`BR-GEN-008`, `BR-REV-010`).
3. **Atomic Merge Execution (`POST /api/v1/reviewer/tickets/merge`):**
   * Acquires `SELECT ... FROM tickets WHERE id = $1 FOR UPDATE` on both Tickets in canonical sorted UUID order to prevent deadlocks under concurrent updates, verifying both remain Active (`409 TICKET_IS_FINAL` otherwise).
   * Moves all `CONFIRMED` `reports` (`ticket_id = targetTicketId`) and retargets unreviewed (`DRAFT` / `PENDING_REVIEW`) `requested_target_ticket_id` references from Source to Target.
   * Merges `ticket_affected_users` idempotently (`ON CONFLICT DO NOTHING`) and deletes Source affected rows so distinct affected users are preserved without duplicates.
   * Marks unsent Source `email_notification_logs` (`status <> 'SENT'`) as terminally failed so stale Source ticket links are never dispatched, then reassigns all Source `email_notification_logs` (`ticket_id = targetTicketId`) so `SENT` audit history is retained without violating `ON DELETE RESTRICT`.
   * Updates Target `title`, `summary`, active `categoryId`, `severity`, `reevaluation_revision++`, marks prior unreviewed `ticket_ai_reevaluations` on Target as `is_outdated = true`, appends a `REPORT_ATTACHED` public activity on Target, and replaces Target's responsible departments using `UC-REV-006` rules (preserving retained completed departments and auto-resolving Target immediately if all remaining departments are complete per `BR-DEP-007`).
   * **Deletes the Source Ticket** row (`DELETE FROM tickets WHERE id = sourceTicketId`), which cascades deletion of Source's department assignments, public activities, `activity_evidence_images` rows, thread messages, feedback submissions, `ticket_ai_reevaluations`, and `ticket_embeddings` without falsely marking an unresolved duplicate as `RESOLVED`. Records `MERGE_TICKETS` entries in `audit_logs` referencing both `targetTicketId` and `sourceTicketId` (recording `sourceDeleted: true`).
   * Dispatches best-effort object storage deletion (`media.DeleteObjects`) for Source's cascaded `activity_evidence_images` and post-commit `ticket_embeddings` refresh for Target (and `RESOLVED` email notifications if Target auto-resolved).

## Consequences

* Keeps Freeze 1 canonical Ticket states (`CONFIRMED`, `IN_PROGRESS`, `WAITING_INFORMATION`, `RESOLVED`) intact without adding a `MERGED` status or distorting resolution metrics with unresolved duplicate tickets.
* Preserves `BR-GEN-006` strictly without exception: every remaining Ticket continues to hold at least one `CONFIRMED` Report.
* `audit_logs` retains immutable `MERGE_TICKETS` trace entries for both `targetTicketId` and `sourceTicketId` even after the Source Ticket row is deleted.
* `tickets.SaveState` persists `category_id` alongside `title`, `summary`, and `severity`.
