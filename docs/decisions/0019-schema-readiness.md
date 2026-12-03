# 0019 Verify Goose migrations in API readiness

- **Status** Accepted
- **Date** 2026-12-03

## Context

An API build could report ready against a PostgreSQL volume whose Goose migrations lagged behind. Resolved Ticket reads then failed when the feedback query referenced columns introduced by the binary feedback migration.

## Decision

The API embeds the SQL migrations shipped with the build. Readiness requires PostgreSQL connectivity and an applied Goose history entry for every embedded version. A missing history table or pending version makes the database check unavailable and logs the pending versions with instructions to run `make migrate`.

## Consequences

Operators apply migrations explicitly before routing traffic to the API. Readiness uses read-only queries and recovers on the next probe after migration. API liveness remains independent of dependencies.
