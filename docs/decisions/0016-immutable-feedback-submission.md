# 0016: Immutable Feedback Submission

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

Resolution feedback records the reporter’s assessment at the time of submission. A confirmation step makes the permanent decision clear and a private receipt lets reporters verify what they submitted.

## Decision

`UC-FBK-001` creates one immutable feedback set per eligible reporter on a resolved ticket. `POST /api/v1/tickets/:ticketId/feedback` returns `201` on the first submission and `409 FEEDBACK_ALREADY_SUBMITTED` on repeat. The existing unique key backs the insert-only transaction. Once submitted, public detail returns the caller’s own receipt with `viewerCanSubmitFeedback: false` and no-store caching.

## Consequences

`UC-FBK-002` and new `UPDATE_FEEDBACK` audit writes are retired. Historical audit records and feedback timestamps remain readable. The web and API move to POST together. The existing schema supports the change.
