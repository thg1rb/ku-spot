# KU Spot — Testing Strategy & Verification Standards

This document defines the verification commands, test pyramid, mandatory domain invariant test matrix, and AI evaluation standards for **KU Spot**.

---

## 1. Standard Verification Commands

Always run the repository-wide check before finishing code changes:

```sh
make check          # Runs Compose validation and all three service checks
make check-web      # Prettier, ESLint/SonarJS, Knip, TypeScript, Vitest, and Next.js build
make check-api      # gofmt, module verification, go vet, golangci-lint, race tests, and Go build
make check-ai       # uv lock/sync, Ruff format/lint, Pyright, pytest, and app factory import
make check-compose  # Validates core, development, and quality Compose syntax
make format         # Auto-formats apps/web (Prettier), apps/api (gofmt), and apps/ai (Ruff)
make smoke          # Full running stack HTTP + dependency readiness verification
make smoke-outage   # Stops AI container, verifies degraded 503 readiness and automatic 200 recovery
```

### Automated Path-Filtered CI (`.github/workflows/ci.yml`)

GitHub Actions runs automatically on Pull Requests targeting `develop` or `main` (open a **Draft PR** for continuous checks on feature-branch pushes without duplicate runs), on `push` to `develop`/`main`, and via `workflow_dispatch`:

* **3 Clean Checks (`CI / Web`, `CI / API`, `CI / AI`):** Each job opens with a fast `dorny/paths-filter@v4` step (~5s). Service setup and tests are path-filtered. A manual workflow dispatch runs all services.
* **`CI / Web`** runs Prettier, ESLint with SonarJS and complexity and size limits, Knip, TypeScript, Vitest, and the Next.js build for `apps/web/**` changes.
* **`CI / API`** runs gofmt, module verification, go vet, golangci-lint v2.15.0 with the expanded linter set, race tests against PostgreSQL 18.7, and the Go build for `apps/api/**` changes. The job also validates the core and development Compose configurations for changes to their files, service Dockerfiles, or `infra/**`.
* **`CI / AI`** checks and syncs the uv lock, checks Ruff formatting and the expanded lint rules, runs Pyright and pytest, and verifies the app factory import for `apps/ai/**` changes.

Changes to `.github/workflows/ci.yml` trigger all three service check sets. Locally, `make check-api` uses an installed golangci-lint v2.15.0 or runs the pinned release through Go.

### Per-Service Test Commands

| Service | Command | Scope |
| --- | --- | --- |
| **Web (`apps/web`)** | `cd apps/web && bun run format:check && bun run lint && bun run audit:deadcode && bun run typecheck && bun run test` | Prettier formatting, ESLint, Knip, TypeScript, and pure domain/store unit tests (`tests/*.test.ts` via Vitest) |
| **Web E2E** | `cd apps/web && bunx playwright test` *(when E2E suite added)* | Full browser journeys across Public, Reporter, Reviewer, Department, Admin |
| **API (`apps/api`)** | `cd apps/api && go test -race ./...` | Domain state machines, authorization, HTTP handlers, PostgreSQL integration tests (paired with `gofmt`, `go vet`, and `golangci-lint` v2 via `.golangci.yml`) |
| **AI (`apps/ai`)** | `cd apps/ai && uv run --locked ruff check . && uv run --locked ruff format --check . && uv run --locked pyright && uv run --locked pytest` | Ruff Python lint/format, Pyright, FastAPI API contract tests (`tests/test_triage_api.py`), provider unit/mock tests (`tests/test_gemini_provider.py`), deterministic severity, vector blending, and error handling. |

---

## 2. Mandatory Feature Testing Policy & Test Pyramid

> **Rule (No Untested Features):** Every time a new feature is developed in **any service** (`apps/web`, `apps/api`, or `apps/ai`), the agent or contributor MUST create or extend dedicated automated test file(s) (`apps/web/tests/*.test.ts`, `apps/api/**/*_test.go`, `apps/ai/tests/test_*.py`) covering the feature's happy paths, failure/fallback paths, and relevant domain invariants. Feature PRs without automated tests are incomplete.

1. **`apps/api` (Go):**
   - **Domain Unit Tests (`internal/modules/*/domain/`):** Pure Go table-driven tests with zero DB/network dependencies covering all state transitions, Separation of Duties, Exclusive Admin, multi-department auto-resolve, and record numbering.
   - **Integration Tests (`adapters/outbound/postgres/` & HTTP handlers):** Set `KU_SPOT_TEST_DATABASE_URL` to a local PostgreSQL database with schema creation privileges. Tests use per-run disposable schemas and invoke the pinned Goose migrations with `make migrate`, verifying SQL constraints, optimistic version conflicts, transaction atomicity, and public DTO redaction.
   - **Campus authorization:** Verify all six campus GETs and both report/activity image GETs return `401 UNAUTHENTICATED` for missing, invalid, expired, and deactivated sessions. Cover retired-route 404s, authenticated administrator reads, and private thread-image 404s.
   - **MinIO retention verification:** With `KU_SPOT_TEST_DATABASE_URL` set, run `go test -race -count=1 ./internal/bootstrap -run '^TestDuplicateReportDraftPostgres$'` from `apps/api`. Set `KU_SPOT_TEST_S3_ENDPOINT`, `KU_SPOT_TEST_S3_ACCESS_KEY_ID`, and `KU_SPOT_TEST_S3_SECRET_ACCESS_KEY` for a local MinIO instance. The test uses the `ku-spot-duplicate-draft-test` bucket and removes its test objects. It uses in-memory storage when the endpoint is unset.
2. **`apps/ai` (Python):**
   - **Unit & Contract Tests (`apps/ai/tests/`):** FastAPI `TestClient` + mocked JEV provider verifying request/response schemas against [contracts/ai-gateway.md](../contracts/ai-gateway.md), invalid model output rejection, and timeout/error handling.
   - **Offline Evaluation (`apps/ai/evaluation/`):** Golden benchmark suite measuring AI quality metrics (see Section 4).
3. **`apps/web` (Next.js / TypeScript):**
   - **Unit Tests (`apps/web/tests/`):** Client validation, formatting, pagination, API-backed screens, and access guards.
   - **E2E Tests (Playwright):** Critical end-to-end user journeys, responsive layouts (including 5-card desktop grid), and error/fallback banners.

---

## 3. Mandatory Domain Invariant Test Matrix

Any PR implementing or modifying a module MUST include automated tests covering the corresponding rows below:

| Domain Area | Rule IDs | Required Test Cases |
| --- | --- | --- |
| **Auth Provider Boundary** | `BR-AUTH-001`, `BR-AUTH-004` | Google OAuth 2.0 callback accepts verified `@ku.th` (`hosted_domain == "ku.th"`) and rejects non-`@ku.th` domains; `identity` use cases run cleanly against a mock `AuthProvider` implementation proving provider pluggability. |
| **Role & Department Constraints** | `BR-ROLE-002`, `BR-ROLE-003`, `BR-ROLE-007` | Reject assigning `ADMINISTRATOR` + any other role; reject assigning a department to `ADMINISTRATOR`; reject `DEPARTMENT_STAFF` with 0 or >1 departments; block `ADMINISTRATOR` from operational Ticket/Report endpoints (`403`). |
| **Separation of Duties** | `BR-ROLE-004`, `BR-ROLE-005`, `BR-DEP-009` | Reviewer cannot confirm/reject own Report (`403`); **two-level Ticket SoD:** Reviewer cannot `confirm-existing` someone else's Report into a Ticket where Reviewer already has a Confirmed Report (`403`); Reviewer cannot edit departments on own Ticket (`403`), and assigned staff cannot request info on own Ticket (`403 SEPARATION_OF_DUTIES_VIOLATION`); Department Staff cannot start/resume/record action/complete/undo completion on Ticket containing own Confirmed Report (`403`). |
| **Report Lifecycle & Optimistic Lock** | `BR-RLC-001`..`010`, `BR-RPT-008`..`012`, `BR-AUD-005` | Editing `PENDING_REVIEW` increments `version` and sets prior AI runs `is_outdated = true`; Reviewer confirm/reject with stale `expectedVersion` returns `409 STALE_REPORT_VERSION`; cannot edit/cancel after `CONFIRMED`/`REJECTED`; `REJECTED` requires non-empty reason; `confirm-existing` validates and audits Reviewer-verified `categoryId`/`severity`/`departmentIds` + `overrides` without overwriting target Ticket fields; the retired Reviewer write returns `404` and preserves Confirmed Report content and version. |
| **Media, Staged Uploads & EXIF Stripping** | `BR-RPT-003`..`005` | Reject 0 images or >5 images on submit; reject >10 MB; reject non-PNG/JPEG (e.g., video/PDF/spoofed extension); assert uploaded JPEG with GPS/camera EXIF tags has **zero EXIF metadata** in stored/served output; **staged upload ownership & visibility:** another user receives `404 NOT_FOUND` when previewing someone else's staged `imageId` and cannot bind it, expired staged images (>24h unattached) are rejected on bind and purged by cleanup, and attached image reads enforce parent Report visibility (`DRAFT`/`PENDING_REVIEW` private vs. `CONFIRMED` public). |
| **Duplicate final Report to Draft** | `UC-RPT-006`, `BR-RPT-016` | Verify ownership and status, independent image keys and private previews, rollback cleanup, source retention isolation, audit, and My Reports navigation and error recovery. |
| **30-Day Retention Purge** | `BR-RET-001`..`004` | Purge job deletes `DRAFT` ≥30d from `created_at` and `CANCELLED` ≥30d from `cancelled_at`; preserves `DRAFT`/`CANCELLED` <30d; never deletes `CONFIRMED` or `REJECTED`. |
| **Reviewer Ticket Metadata** | `BR-REV-015`, `UC-REV-008` | Edit all Active states, reject final and self-reported Tickets, validate input, preserve no-ops, verify audit and public activity, invalidate unreviewed AI runs, refresh embeddings after commit, and verify migration downgrade and reapply. Web tests cover the editor, recovery, and timelines. |
| **Ticket State Machine** | `BR-STA-001`..`011`, `BR-TKT-005`..`007` | Verify all allowed transitions (`CONFIRMED → IN_PROGRESS`, `CONFIRMED/IN_PROGRESS → WAITING_INFORMATION`, `WAITING_INFORMATION → IN_PROGRESS`, System `IN_PROGRESS → RESOLVED`, System `WAITING_INFORMATION → RESOLVED` via `BR-DEP-007`); reject direct manual transition to `RESOLVED`; reject `request-info` when already `WAITING_INFORMATION` (`409 TRANSITION_FORBIDDEN`); assert Final Tickets (`RESOLVED`) reject new Reports, `Mark Affected`, department changes, and reopen attempts. |
| **Multi-Department Resolution & Concurrency** | `BR-DEP-001`..`007` | Ticket with 2 departments stays `IN_PROGRESS` after 1st completes; auto-resolves immediately to `RESOLVED` when 2nd completes; adding a 3rd department before completion preserves completed state of existing departments and waits for the 3rd; removing the only incomplete department triggers Auto-`RESOLVED` immediately from both **`IN_PROGRESS` and `WAITING_INFORMATION`**; **PostgreSQL concurrency integration tests:** (a) 2 departments completing simultaneously and (b) Reviewer removing an incomplete department concurrently with another department completing both serialize via `FOR UPDATE`, end in `RESOLVED`, and emit **exactly 1** `AUTO_RESOLVED` public activity event. |
| **Undo Department Completion** | `BR-DEP-010`, `BR-AUD-007` | Verify both operational statuses are preserved, including waiting after an incomplete department is removed. Verify Final and incomplete conflicts, audit and public activity, completion-versus-undo and double-undo serialization, and resolution evidence after same-timestamp undo and re-completion. |
| **AI Decision Support, Freshness & Fallback** | `BR-GEN-008`, `BR-AI-002`, `BR-AI-013`, `BR-AI-015`..`020` | Submit succeeds and enters `PENDING_REVIEW` with `ai_analysis_runs(status='FAILED')` when triage AI fails/times out; AI shortlist contains **only Active Tickets**; attaching a Confirmed Report to an Existing Active Ticket increments `tickets.reevaluation_revision`, marks prior unreviewed `ticket_ai_reevaluations` outdated, and creates a new revision-pinned record without mutating live Ticket fields; **out-of-order/stale re-evaluation test:** applying an older revision (even if it finished later) fails with `409 STALE_REEVALUATION`, applying a fresh re-evaluation that changes departments preserves retained completion flags and evaluates Auto-`RESOLVED`, and `UC-AI-003` AI failure records `ticket_ai_reevaluations(status='FAILED')` while keeping the `CONFIRMED` Report and Ticket data intact; high report count alone does not auto-upgrade Severity. |
| **Privacy & Thread Isolation** | `BR-AUTH-008`..`010`, `BR-THR-001`..`005`, `BR-PUB-010` | Public Feed/Ticket/Report/Profile JSON never contains `email`, `realName`, `providerSubjectId`, `avatarUrl`, `DRAFT`/`PENDING_REVIEW`/`REJECTED`/`CANCELLED` reports, `Ticket Candidate`, or `threadMessages`; changing Username updates historical Public Reports; Thread allows active non-Admin assigned `DEPARTMENT_STAFF` and Confirmed Reporters. Reviewer-only access returns `403 THREAD_ACCESS_DENIED` on thread routes and `404 NOT_FOUND` on image previews. Multi-role users act in their eligible capacity with confirmed ownership taking precedence for participation; Only eligible assigned staff can call `request-info` from `CONFIRMED`/`IN_PROGRESS` (emits one `STATUS_CHANGED` plus one email per eligible recipient); `thread/messages` allows posting **only in `WAITING_INFORMATION`** (`409 THREAD_READ_ONLY` otherwise) including follow-up messages by participants, with zero email rows, zero notification wakes, and no duplicate `STATUS_CHANGED`; `IN_PROGRESS` allows read-only history when messages exist; `CONFIRMED` and `RESOLVED` stay hidden/closed. |
| **Affected, Feedback & Email** | `BR-AFF-001`..`007`, `BR-FBK-001`..`009`, `BR-NOT-003`..`005` | Affected toggle works only on Active Tickets and is unique per user; Feedback works only on `RESOLVED` Tickets for Confirmed Reporters of that Ticket and supports one immutable submission. Verify binary verdicts, required reasons, `409 FEEDBACK_ALREADY_SUBMITTED`, `viewerCanSubmitFeedback: false` after submission, read-only receipt rendering, overall rates, and privacy across public and analytics views. Verify confirmation and rejection target the Report owner. Opening emails deduplicate recipients, exclude the author, and repeat after a resume and new opening. Verify progress and both auto-resolution paths, current-assignment evidence ordering, recipient eligibility rechecks, inline MIME and link fallback, legacy rows, guarded Goose rollback, and SMTP/rendering failure isolation. Keep private text out of public and audit projections. Affected-only users never receive emails. |

---

## 4. AI Evaluation Standards (`apps/ai/evaluation/`)

Before releasing prompt, model, or similarity scoring changes in `apps/ai`, benchmark against the offline golden dataset in `apps/ai/evaluation/` and track:

* **Category Classification:** Macro/Weighted Precision, Recall, and F1-score per category.
* **Duplicate Detection:** Precision, Recall, and Top-1 / Top-3 match accuracy against Active Tickets (ensuring zero false grouping across distinct buildings/incidents).
* **Severity Assessment:** Accuracy and confusion matrix across `CRITICAL`, `HIGH`, `MEDIUM`, `LOW` (especially zero false negatives on `CRITICAL` safety hazards).
* **Department Recommendation:** Recall@K for single- and multi-department incidents.
* **Latency & Reliability:** p50 / p95 inference latency under the `15s` upstream budget and valid JSON schema compliance rate (`100%` after parser/validation layer).

Private thread acceptance includes mixed and image-only messages, session ordering, status-gated reads, sanitized attachments, and storage failure retry on all resolution paths.

### Reviewer Report reassignment

Exercise Move and Split cardinality, role and ownership guards, opposite-direction locking, rollback, location copying, public redaction, live thread access changes, revision-pinned AI and embeddings, event constraints, and owner-only reassignment outbox delivery. Verify optional Preview success, outage, and stale selections in the Reviewer UI.

**Detach and Reject (UC-REV-011).** Verify reason validation and Separation of Duties, both branches and all Active states, last-Report concurrency, public Report and image revocation, Reporter thread revocation, generic public activity, AI and embedding refresh, paired audits, outbox preservation and retry suppression, and both MinIO object types. Exercise compatible and guarded Goose downgrade and the Reviewer dialog’s conflict recovery.

## 5. Local code quality and coverage

`make quality-coverage` runs Vitest V8, Go race/atomic coverage, and
pytest-cov with branch measurement. Set `KU_SPOT_TEST_DATABASE_URL` to a
disposable PostgreSQL database whose test user can create schemas to include
the Go integration suite. The coverage report records whether it ran and
uses null for unavailable metrics. Go native coverage measures statements.
Coverage defaults to two Vitest workers. Set `VITEST_MAX_WORKERS` to tune
local concurrency.

`make quality-audit` collects ESLint/SonarJS, Knip, golangci-lint, Ruff, and
Pyright diagnostics and exports finding counts. The audit records findings
without failing the command for those findings. Analyzer execution errors
fail the command after the other analyzers finish. The standard service
checks enforce the promoted rules and tools.
Knip allows unused shadcn/ui exports and types because the primitives form a
reusable component library.

1. Run `make quality-up` to start the isolated SonarQube project on loopback
   port 9010. Set `SONAR_PORT` consistently for all quality commands to use a
   different port. Docker must meet SonarQube's Elasticsearch host limits.
2. Run `make quality-scan` to generate fresh coverage, scan, wait for analysis,
   and export. The scanner uses an AMD64 image, including on ARM64 Docker hosts.
   First boot rotates the default administrator password and caches a local
   user token and password in `.quality/.sonar-token` with mode 0600. For an
   already configured instance, set `SONAR_TOKEN` to a user token with analysis
   and Browse permissions. Local database credentials are configured with
   `SONAR_DB_PASSWORD` before the database is first initialized.
3. Run `make quality-report` to re-export the current analysis, or
   `make quality-down` to stop the stack and retain its volumes.

Agents should read `.quality/coverage-summary.json`,
`.quality/lint-audit-summary.json`, and `.quality/sonar-report.json` for
counts and file-level evidence. The Markdown summaries are review guides.
Use analyzer-specific JSON for original diagnostics and inspect the source
before classifying a finding. The exporter tests run with
`python3 -m unittest discover -s scripts -p 'test_*.py' -v`.

## Multi-campus acceptance

Run TestBaselineMigrationsRoundTripPostgres against an isolated PostgreSQL schema to verify rollback, seed restoration and readiness (ADR 0036). Exercise all five roles, invalid role and scope combinations, cross-campus direct access, same-campus relationship checks, bounds, and per-campus name uniqueness. Verify disabled-campus creation denial alongside existing work completion and historical access. Test both kinds of report campus switch, version and AI invalidation, duplicate fallback, and confirmed immutability. Verify campus-scoped matching and taxonomy, AI backward compatibility, and unchanged outage behavior. Web tests cover onboarding, profile fallback, feed and map switching, ticket-originated report defaults, and scoped administration. Validate OpenAPI schema, operation completeness and route parity.
