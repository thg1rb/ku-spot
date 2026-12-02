# 0011 — Email templates, Mailpit, and expanded notifications

- **Status:** Accepted
- **Date:** 2026-11-30

[ADR 0013](0013-email-thread-initial-only-progress-updates-and-inline-evidence-images.md) updates the notification triggers and evidence rendering described here.

## Context

ADR 0010 introduced asynchronous Major Event Email. Reporters also need to learn when their reports are rejected, when a private thread receives a message, and when they can rate a resolution.

## Decision

Keep one outbox row per eligible recipient in the triggering transaction. Capture the event's content and links as private JSONB. Confirmation and rejection target the Report owner. Resolution targets distinct Confirmed Reporters. Every private thread message targets active Confirmed Reporters other than the author. Recheck active status, Confirmed Report ownership, and address before delivery. An ineligible thread delivery ends without a transport attempt.

Render the snapshot after commit through shared embedded plain-text and HTML layouts. Preserve entered text and bound private thread excerpts to 1,000 Unicode characters plus an ellipsis. Include only public author usernames, Ticket roles, and applicable department names. Keep thread text out of public and audit projections.

Select delivery through the email sender boundary. Base Compose can use the structured log sink or configured SMTP. The dev override runs loopback-published Mailpit and uses unauthenticated SMTP on its isolated Compose network. SMTP supports authenticated STARTTLS and implicit TLS.

## Rollout and rollback

Stop the old outbox worker, apply `make migrate`, and restart the API with the new worker. Legacy rows render with the original subject and ticket link. Both renderer and SMTP failures use the existing retry schedule. Delivery can repeat if SMTP accepts the message before the application records it as sent.

Goose Down restores the former schema and drops the snapshot column if the outbox has no rejection rows. It aborts before modifying the schema when rejection rows exist. Keep the expanded schema in that case.
