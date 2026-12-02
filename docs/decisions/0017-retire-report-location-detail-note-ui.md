# 0017 Retire the separate Report location note input

- **Status** Accepted
- **Date** 2026-12-02

## Context

Reporters could already describe landmarks, rooms, and floors in the Step 1 problem description. The separate `#place-note` input in Step 3 duplicated that work and added friction on mobile and desktop.

## Decision

Remove `#place-note` from the web Report creation and edit forms. Guide Reporters to put landmarks, rooms, and floors in `description` while Step 3 captures the location and map pin.

Retain `location_detail_note` in the database, `locationDetailNote` on Go API and OpenAPI write and AI rephrase requests, and `detailNote` on Report and Ticket read responses. Public Report and Ticket views and Reviewer and Department views continue to display saved notes.

New web Reports send `null`, including Reports that prefill their location from an active Ticket. Existing `DRAFT` and `PENDING_REVIEW` Reports show saved notes as read-only text in Step 3. Web edits, draft submission, and AI rephrase carry the saved note through, including after a pin or building change.

## Consequences

The change requires no schema migration and preserves API compatibility. Historical notes remain readable and searchable. Editing a legacy draft or pending Report preserves its location note.
