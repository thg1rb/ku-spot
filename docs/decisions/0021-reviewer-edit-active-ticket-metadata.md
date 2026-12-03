# 0021: Reviewer direct edit of Active Ticket metadata

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Reviewers need to correct published Ticket metadata during normal campus operations.

## Decision

`UC-REV-008` adds `PATCH /api/v1/reviewer/tickets/:ticketId` for Title, Summary, Category, and Severity. The transaction locks the Ticket, enforces Active status and Ticket-level Separation of Duties, and requires a valid active category. An identical request preserves the Ticket and produces no side effects.

Changed edits increment `reevaluation_revision`, mark unreviewed AI re-evaluations outdated, record `UPDATE_TICKET` with its before/after audit diff, and append `TICKET_UPDATED` to the Public Activity Timeline. The public entry identifies only the changed fields.

After commit, the existing embedding hook refreshes `ticket_embeddings`. An AI outage leaves the edit committed.
