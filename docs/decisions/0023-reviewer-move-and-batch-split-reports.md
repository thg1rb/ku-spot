# 0023 — Reviewer Move and Batch Split Reports

- **Status:** Accepted
- **Date:** 2026-12-03

## Decision

- UC-REV-009 moves a Confirmed Report between distinct Active Tickets. Lock both Ticket rows in sorted UUID order. Check Separation of Duties for the Report, Source Ticket, and Target Ticket. A Source with one Confirmed Report returns `409 LAST_REPORT_USE_MERGE` and the UI links to Merge with Source prefilled. This preserves BR-GEN-006.
- UC-REV-010 splits one or more Confirmed Reports while leaving at least one in the Active Source. Lock Source, verify Ticket-level Separation of Duties, and create a Confirmed Ticket with Reviewer-chosen fields and assignments. Copy the selected primary Report's stored location and pin. Optional read-only AI Preview sends the selection and active master data to `POST /v1/triage/summarize-ticket` with embeddings disabled. On AI failure or selections above 50, manual Split remains available.
- Each surviving existing Ticket with a changed membership starts UC-AI-003 at a fresh revision. Refresh embeddings after commit, including the initial embedding for a newly split Ticket.
- Save neutral `REPORT_DETACHED` activity on Source and write the destination activity, audit entries, and per-Report `REPORT_REASSIGNED` outbox rows in the same transaction. Email active owners and suppress delivery when a subsequent reassignment supersedes the destination. Private thread eligibility follows current Confirmed membership and Ticket status.
