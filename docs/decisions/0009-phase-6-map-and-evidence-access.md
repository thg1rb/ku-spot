# 0009: Phase 6 Map Limits and Evidence Access

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The unpaginated campus map needs a bounded result size. A distinct status for anonymous requests to staged evidence reveals whether a private image ID exists.

## Decision

The unpaginated Map endpoint returns at most 500 matching markers, ordered by confirmation time and Ticket ID descending, along with `totalItems` and `truncated` (`true` when unpaginated results exceed the 500-marker cap). Explicit pagination keeps the Feed page window (`truncated: false`).

Staged activity evidence is visible only to its uploader with an active session. Missing, expired, and inaccessible images return `404 NOT_FOUND`. Invalid evidence bindings, including foreign IDs, return `422 VALIDATION_ERROR`.

## Consequences

Clients can use filters or explicit pagination to reach older map results. Department commands receive the same validation error for unavailable and foreign evidence, and bound evidence remains publicly viewable.
