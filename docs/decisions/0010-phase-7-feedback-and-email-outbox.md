# 0010: Phase 7 Feedback and Email Outbox

- **Status** Accepted
- **Date** 2026-11-30

## Decision

Use four required 1–5 scores for speed, quality, communication, and overall.
Public Ticket Detail shows the response count, mean of all four scores, and
one meter per dimension. Only the eligible signed-in author can read their
own submission through the viewer fields.

Create one pending email row per eligible recipient in the same transaction
as the triggering change. PostgreSQL enqueue failures roll back that
transaction. The worker claims committed rows under a row lock and sends
through TLS SMTP or the local log sink. SMTP failures are retried after one
and five minutes, with a maximum of three failed attempts.

## Consequences

A process failure after SMTP acceptance and before recording delivery can
cause redelivery. Private thread text and feedback comments stay out of the
outbox, public activity, and audit details.
