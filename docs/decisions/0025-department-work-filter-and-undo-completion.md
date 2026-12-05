# ADR 0025 — Department Work Filter and Undo Completion

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

Department staff need to distinguish their pending work from Active Tickets waiting for other departments and correct an accidental completion before the Ticket resolves.

## Decision

The Active dashboard supports `myCompletion=pending|completed`. Its summary splits `activeCount` into `pendingCount` and `waitingOthersCount`. All summary counts and list items exclude Tickets where the caller is a Confirmed Reporter.

`UC-DEP-005` permits any eligible staff member of a completed assigned department (`BR-TKT-012`) to undo completion in `IN_PROGRESS` or `WAITING_INFORMATION`. The operation requires a trimmed public reason with 1–2,000 Unicode code points and no NUL. The Ticket keeps its status. `RESOLVED` remains immutable.

Undo serializes with completions and assignment changes using the parent Ticket’s `FOR UPDATE` lock. It clears assignment completion fields and appends a public event and audit entry without sending email.

## Consequences

A later completion can contribute fresh evidence to the resolution email. An internal activity sequence identifies the order of new completion and undo events even when timestamps coincide. Earlier activities remain visible, and migration rollback is refused while undo history exists.
