# 0024 — Reviewer Detach and Reject or Void Active Ticket

- **Status:** Accepted
- **Date:** 2026-12-04

## Decision

Reviewers can retract a mistaken confirmation, including a Report published with PII under BR-REV-008. UC-REV-011 is the audited exception to BR-RLC-004. Only eligible Reviewers can transition a Confirmed Report on an Active Ticket to Rejected, with a required private reason. Under the Ticket lock, check Ticket Separation of Duties before final status and check Report Separation of Duties before validating the reason.

When other Confirmed Reports remain, the Report and its images leave the public projection and thread access follows current membership. The public REPORT_DETACHED event carries a fixed generic summary. Keep the rejection reason in authorized Report views, the owner notification, and internal audit records. Invalidate unsent confirmation and reassignment emails for the detached Report in the same transaction. Before delivery, confirmation emails require the Report to remain Confirmed on their Ticket. Re-evaluate the surviving Ticket and refresh its embedding after commit.

Voiding the last Report's Ticket requires explicit confirmation under the Ticket lock. Delete the empty Ticket as in ADR 0017, preserving the four canonical Ticket states and resolution metrics. Keep sent email snapshots, mark unsent Ticket emails failed, and clear all Ticket references on those rows. The foreign key uses ON DELETE SET NULL. Both branches audit the Ticket and Report and queue the owner's rejection notification atomically. Sweep cascaded public evidence and private thread image objects after commit.

## Rollout

Apply the migration before routing writes to the new API. The downgrade refuses to discard voided Ticket notification history. Report and activity image responses use no-store. Previously cached public responses can expire under their original cache policy.
