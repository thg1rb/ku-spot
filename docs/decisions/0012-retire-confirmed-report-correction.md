# 0012 — Retire Confirmed Report correction

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

`UC-REV-005` allowed Reviewers to change a linked Confirmed Report while its parent Ticket was Active. Report content belongs to the Reporter who submitted it.

## Decision

Retire `UC-REV-005` and remove `PATCH /api/v1/reviewer/reports/{id}/correction`. Only the owning Reporter can edit the Report's `title`, `description`, and location, while the Report is `DRAFT` or `PENDING_REVIEW`. During confirmation, the Reviewer can set the separate display title (`reportTitle` in the request, stored as `ai_generated_title`). Confirmed Report content and its display title are read-only on every Ticket.

## Consequences

`UC-AI-003` is triggered only by attaching a Confirmed Report to an Existing Active Ticket through `UC-REV-002`. Both confirmation paths continue to refresh Ticket embeddings. Historical `CORRECT_CONFIRMED` audit entries and their display label remain available.
