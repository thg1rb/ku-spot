# ADR 0033 — Authenticated campus read access

## Context

Advisor feedback limits KU Spot's issue data to the Kasetsart University community. The feed, map, ticket and confirmed report details, reporter profiles, master data, and evidence contain campus information.

## Decision

Campus reads and writes require an active session from an approved `@ku.th` account. The six campus reads move to `/api/v1/campus/*`, and the previous URLs return 404. Report and activity image reads also require authentication. Missing, invalid, expired, and inactive sessions receive `401 UNAUTHENTICATED` on these eight reads.

Exclusive administrators can read campus data and evidence. Their operational writes remain forbidden. Campus projections expose the mutable username and exclude private identity attributes and thread content. Private threads and thread images follow ADRs 0020 and 0031, including `404 NOT_FOUND` for inaccessible images.

The unauthenticated service surfaces are health probes (`/healthz`, `/readyz`, `/api/health`), login and OAuth (`/login`, `/login/start`, `/api/v1/auth/login`, `/api/v1/auth/callback`), and loopback-only development Swagger. The Web shell gates campus pages before mounting their content. It keeps the session cookie scoped to `/api/v1` and uses the browser URL to preserve path, query, and fragment on return from login.

## Rollout

Deploy the API and Web together because their route prefix changes. The `public_activity_events` table and internal projection names stay in place to avoid a schema migration and keep notification evidence delivery compatible.
