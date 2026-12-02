# 0010: Phase 7 Feedback and Email Outbox

- **Status:** Accepted. [ADR 0011](0011-email-templates-mailpit-and-expanded-notifications.md) supersedes the transport, event, and thread-content decisions. [ADR 0015](0015-binary-feedback-and-dissatisfaction-reasons.md) supersedes the feedback decision and retains its privacy baseline.
- **Date:** 2026-11-30

## Context

Phase 7 introduces resolution satisfaction feedback on `RESOLVED` Tickets and asynchronous Major Event Email delivery via SMTP or a local log sink without blocking operational state transitions.

## Decision

Use four required 1–5 scores for speed, quality, communication, and overall.
Public Ticket Detail shows the response count, mean of all four scores, and
one meter per dimension. Only the eligible signed-in author can read their
own submission through the viewer fields. Whitespace-only comments normalize to
`NULL`.

Create one pending email row per eligible recipient in the same transaction
as the triggering change. PostgreSQL enqueue failures roll back that
transaction. The worker claims a committed row in a short transaction under
`FOR UPDATE SKIP LOCKED`, sends outside the database transaction through TLS
SMTP or the local log sink, and records `SENT` or `FAILED` afterward. SMTP
failures are retried after one and five minutes, with a maximum of three failed
attempts.

## Consequences

A process failure after SMTP acceptance and before recording delivery can
cause redelivery. Private thread text and feedback comments stay out of the
outbox, public activity, and audit details.
