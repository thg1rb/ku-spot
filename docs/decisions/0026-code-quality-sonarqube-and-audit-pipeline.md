# ADR 0026 — Code Quality and SonarQube Audit Pipeline

**Status** — Accepted. Wave 5 promoted the verified static checks.

## Context

KU Spot needs a repeatable baseline across the Web, API, and AI services
before maintainability refactors can be prioritized and verified.

## Decision

Use SonarQube Community Build in `compose.quality.yaml` with a dedicated
PostgreSQL database and persistent data. Publish SonarQube on loopback port
9010 by default. Run the pinned scanner in a container and export SonarQube
REST results and local advisory findings for automated inspection. Keep local
credentials and generated reports in ignored paths. Commit only the baseline
and the evidence needed to reproduce its measurements.

Enforce verified static checks in `make check` and the three path-filtered
CI jobs. Web uses SonarJS, ESLint complexity and size limits, and Knip.
API uses the expanded golangci-lint configuration and keeps the existing Go
architecture boundary test. AI uses the expanded Ruff rules and Pyright.
Keep structured reports available through `make quality-audit`.

SonarQube scans and quality gates remain local and advisory. Trial a new-code
gate with at least 80% coverage, at most 3% duplication, and zero new
confirmed security or architecture violations. Review false positives and run
it in advisory mode for four weeks before proposing required CI enforcement
in a separate PR.

## Consequences

The quality stack can run independently of the application stack. Baseline
comparisons must record tool versions and whether PostgreSQL integration ran.
SonarQube, V8, Go, and pytest coverage retain their native definitions.
