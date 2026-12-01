# 0013 — Opening-only thread emails, department progress, and inline evidence

- **Status:** Accepted
- **Date:** 2026-12-01

## Decision

Each successful `request-info` transition into `WAITING_INFORMATION` queues mail for distinct active Confirmed Reporters other than the author. This includes a new request after work resumes. Follow-up messages remain in the private thread and do not wake the outbox. Legacy queued follow-up messages retain their rendering.

A committed progress update queues `DEPARTMENT_ACTION` email with its full note and bound evidence. Both auto-resolution paths enqueue the resolution summary, completion notes, and evidence from the latest completion of each retained completed department. Each event targets distinct active Confirmed Reporters. Opening, progress, and resolution deliveries recheck the recipient's active status, Confirmed Report ownership, and address before each attempt.

Outbox snapshots store public image metadata. The worker reads bound evidence after commit and uses Go’s standard library to resize PNG and JPEG images to at most 1080 pixels per edge. It embeds images by CID in the HTML alternative using `multipart/related`, with an 8 MiB MIME-encoded attachment budget (accounting for base64 and CRLF expansion to stay within 10 MiB SMTP relay limits) and a five-second image preparation budget. Failed or skipped attachments retain their public preview links. Plain text lists all preview links. The existing multipart format remains available for messages without inline images.

This updates the thread notification and rendering decisions in [ADR 0011](0011-email-templates-mailpit-and-expanded-notifications.md).

## Rollout and rollback

Stop the previous worker before running `make migrate`, then deploy the API with the new worker. Goose Down restores the former event check only if the outbox contains zero `DEPARTMENT_ACTION` rows. The Down migration locks the table and leaves the expanded check in place when it aborts. For application rollback after progress rows exist, finish pending progress deliveries with the new worker before restarting the older API with the expanded schema.
