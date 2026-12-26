# 0036: Pre-production migration baseline

- **Status:** Accepted
- **Date:** 2026-12-26

## Context

Before production launch, 29 incremental migrations included temporary relations and backfills for disposable development data. The team approved a clean reset.

## Decision

Use seven dependency-ordered domain DDL files and one seed migration with 14-digit Goose timestamps. Preserve the final PostgreSQL catalog and fixed seed values. Compare generated policy IDs and timestamps by validity and default expression. Exercise every step and a full rollback and reapplication in TestBaselineMigrationsRoundTripPostgres. ADR 0019 readiness includes the seed version.

## Consequences

Old local and test histories require a reset. This removes database and object storage volumes.

```sh
docker compose down -v
docker compose up -d --wait db minio
make migrate
```

After production deployment, migrations are strictly append-only. Extend version assertions and round-trip tests with each new migration.
