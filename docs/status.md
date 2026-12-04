# KU Spot — Implementation Status & Roadmap

> **Maintenance Rule:** Update this file whenever a vertical slice moves state, a prototype mock is replaced with a live API integration, or an open specification point is resolved.

---

## 1. Current State by Component

| Component | Current Status | Reality Check |
| --- | --- | --- |
| **Infrastructure, Compose & CI** | **Ready (Compose, MinIO and Path-Filtered CI)** | `compose.yaml`, `compose.dev.yaml`, `Makefile`, `scripts/smoke.sh`, and path-filtered GitHub Actions CI (`.github/workflows/ci.yml`: 3 clean jobs `CI / Web`, `CI / API`, `CI / AI` with path-filtered checks, including PostgreSQL-backed API race tests for API and workflow changes) configured. Compose builds MinIO from pinned upstream source and provisions the private local S3 bucket through the API. |
| **`apps/web` (Next.js 16)** | **Live API integration complete** | Public reads, identity, Reporter, Reviewer, Department, and Admin workflows use the typed Go API client. Sessions synchronize across tabs. Reporter and Department evidence forms support multi-image drop, master-data dropdowns support search, Reporter location details are entered in the description, and action notifications use the campus design tokens. Operational queues show caller-eligible records and counts, and link to Reporter or public views when direct workspace access is denied. See [ADR 0006](decisions/0006-web-api-integration.md) and [ADR 0018](decisions/0018-retire-report-location-detail-note-ui.md). |
| **`apps/api` (Go / Fiber v3)** | **Phase 0–7 core, AI Triage & Hybrid Matching implemented** | Health and readiness, Goose schema, record numbers, audit, Google OAuth sessions, profiles, and administrator user management are available. Identity writes enforce origin and media type. PostgreSQL integration tests cover session expiry and the requirement for every user to have at least one role at commit. Master Data provides auditable admin writes and an active-only public reference endpoint. Phase 3 adds staged media, orientation-preserving EXIF stripping, and expired image and session cleanup. Phase 4 adds the Reporter lifecycle (including reporter-authored `title` per ADR `0008`), attachment visibility, and 30-day persistence cleanup. The live rephrase endpoint provides per-user rate limiting and pin location resolution. Phase 5 adds the Ticket schema, manual Reviewer workspace and decisions, department replacement with immediate auto-resolution, target validation for Report submission, async `POST /v1/triage/analyze` persistence in `ai_analysis_runs` (with `latestAiRun` on report reads, `isOutdated` version tracking, and non-blocking `FAILED` fallback), async `POST /v1/triage/embed-ticket` persistence in `ticket_embeddings`, 3-signal hybrid Active-Ticket duplicate matching (`0.45/0.40/0.15`, calculated on-demand on single-report open/confirm), and `?ids=` hydration on `/api/v1/reviewer/tickets`. Phase 6 adds Public Read, Mark Affected, Department operations, and staged activity evidence. Phase 7 adds private threads, resolved Ticket feedback, a transactional email outbox, and department and system analytics. Operational queue queries apply caller-scoped Separation of Duties before pagination and summary aggregation. Direct workspace reads of self-reported records return `403 SEPARATION_OF_DUTIES_VIOLATION`. Embedded Swagger UI covers the documented API and health operations. `make check-api` validates the OpenAPI schema and examples, checks route parity and operation metadata, and exercises documentation serving. |
| **`apps/ai` (Python / FastAPI)** | **Implemented (Ticket Severity + Multi-Dept Recommendation)** | Pluggable Gemini Triage & Embedding Gateway (`contracts/ai-triage.v1.yaml` `v1.3.0`: `/v1/triage/rephrase`, `/v1/triage/analyze`, `/v1/triage/summarize-ticket` with deterministic 4-factor ticket-level severity per `BR-AI-013` and multi-department recommendation per `BR-AI-010`, `/v1/triage/embed-ticket`, `X-API-Key` auth, unit-length vectors) with `pytest` suite (`apps/ai/tests/`) and cross-domain evaluation demo (`apps/ai/evaluation/demo_cross_domain.py`). |
| **Documentation & Contracts** | **Aligned to Freeze 1 + PR #2** | Root/scoped `AGENTS.md`, BRD, Business Rules (`BR-*`), Use Cases (`UC-*`), Architecture (including Dependency Registry), Data Model, Design System, Contracts (`api-v1.md`, `ai-triage.v1.yaml`, `ai-gateway.md`), ADRs, and Testing specs are synchronized. |

---

## 2. Feature Vertical Slice Matrix

| Slice | Web UI | Go API | AI Gateway | DB Migrations | End-to-End |
| --- | --- | --- | --- | --- | --- |
| Health & Readiness (`/healthz`, `/readyz`, `/api/health`) | Proxies API readiness | Checks connectivity and Goose history | Done | Explicit `make migrate` | PostgreSQL rollback and reapply test covers readiness recovery |
| Auth & Username Profile (`UC-AUTH-001`, `UC-USR-001`) | Live API | Implemented | N/A | Applied in verification | Mock-provider and Web tests pass |
| Admin Users & Audit Logs | Live API | Implemented | N/A | Applied in verification | Mock-provider and Web tests pass |
| Master Data CRUD (`UC-ADM-002`..`004`) | Live admin screens validate forms before writes | Unchanged PATCH requests preserve timestamps and audit history | N/A | Applied in verification | Go unit, PostgreSQL integration, and Web tests cover validation and no-op edits |
| Public Master Data | Typed API client available | Implemented | N/A | Applied in verification | Live HTTP and PostgreSQL tests pass |
| Media Upload & EXIF Stripping (`BR-RPT-003`..`005`) | Reporter and Department evidence uploads use staged media endpoints. | Staged uploads, EXIF stripping, 24-hour expiry, and Report-aligned attachment visibility | N/A | `report_images.report_id` foreign key applied | PostgreSQL visibility, live MinIO, and Web uploader tests pass. See [ADR 0004](decisions/0004-media-storage-and-exif-stripping.md). |
| Report Draft / Submit / Edit / Cancel (`UC-RPT-001`..`004`) | Live Reporter screens (with reporter `title` + AI Rephrase assistant) | Implemented with audit, versioning, `POST /api/v1/reports/rephrase`, and async `ai_analysis_runs` persistence | Live `/v1/triage/rephrase` & `/v1/triage/analyze` | `reports`, `add_report_title`, `ai_analysis_runs` applied | PostgreSQL lifecycle, AI rephrase, async AI analyze, and Vitest live Reporter flows pass. See [ADR 0008](decisions/0008-reporter-authored-report-title.md). |
| Reviewer Direct Ticket Edit (`UC-REV-008`) | Prefilled editor in the Active Ticket action rail | Audited metadata PATCH with Active-only and Ticket-level SoD guards | Invalidates unreviewed re-evaluations and refreshes the embedding after commit | Goose migration adds `TICKET_UPDATED` | Go, PostgreSQL, OpenAPI, and Vitest coverage |
| AI Triage, Embeddings & Ticket Synthesis (`UC-AI-001`..`003`) | Live AI Strip, `MATCHED` tab, separated candidate sections (`UC-AI-001`..`002`), and Ticket re-evaluation Apply / Dismiss / Retry panel (`UC-AI-003`) | Report analyze, `ticket_embeddings` async embed hook, 3-signal Active-Ticket matcher (`UC-AI-001`..`002`), and async `ticket_ai_reevaluations` synthesis, retry, and stale-safe apply (`UC-AI-003`) | **Done** | `ai_analysis_runs`, `ticket_embeddings`, and `ticket_ai_reevaluations` applied | Go unit, PostgreSQL matching/reevaluation/migration, OpenAPI parity, and Vitest Reviewer AI tests pass. See [ADR 0005](decisions/0005-ai-triage-and-similarity.md). |
| Reviewer Triage, Optimistic Lock, Ticket Merge & Dept Edits (`UC-REV-001`..`004`, `UC-REV-006`..`007`) | Live Reviewer queue, separated AI recommendation strip, report decisions, structured Ticket detail with read-only linked Confirmed Reports, AI re-evaluation review controls, and `/reviewer/tickets/merge` workflow | Implemented with audited writes (including AI override auditing per `BR-AUD-005`), two-level SoD, stale-version & stale-reevaluation checks, `latestAiRun` + active-version `aiStatus` queue filtering, `pendingReevaluation` hydration, department replacement with Auto-RESOLVED, and two-ticket merge preview & execution (`UC-REV-007`, [ADR 0017](decisions/0017-reviewer-ticket-merge.md)) | Wired to `/v1/triage/summarize-ticket` (`UC-AI-003`) and `/v1/triage/merge-tickets` (`UC-REV-007`) | Tickets, assignments, public events, `ai_analysis_runs`, `ticket_ai_reevaluations`, and Report FKs applied in verification | Go unit tests, PostgreSQL decision, AI queue hydration/override audit, re-evaluation lifecycle, merge, and resolution race tests, OpenAPI route parity, and Vitest live Reviewer flows pass |
| Public Feed, Search/Filter, Map, Ticket Detail, Report Detail and Profile (`UC-PUB-001`..`005`, `UC-MAP-001`) | Live API, with resource-specific load errors and Ticket retry and back navigation | Published Tickets and confirmed Reports only | N/A | Existing schema and Phase 6 affected/evidence migration | PostgreSQL privacy, username, and filter tests plus Vitest public flows pass |
| Department Operations & Multi-Dept Auto-Resolve (`UC-DEP-001`..`003`, `UC-TKT-001`, `003`, `004`) | Live API with evidence | Audited operations, row-locked auto-resolution, and post-commit outbox delivery | N/A | Activity evidence staging applied | PostgreSQL race tests cover simultaneous completion and completion during Reviewer removal. Vitest covers the staff workspace |
| Private Additional Info Thread (`UC-THR-001`..`002`) | Live API with baseline-aligned session markers and metadata, sender-aligned attachments, and fixed-height composer with caret tracking | Audited private messages, Ticket-level SoD and lifecycle | N/A | Applied in verification | Verified with PostgreSQL, OpenAPI, and Vitest |
| Mark Affected (`UC-AFF-001`) | Live API | Idempotent Active Ticket engagement with a separate affected count | N/A | `ticket_affected_users` applied | PostgreSQL and Vitest tests pass |
| Duplicate final Report to Draft (`UC-RPT-006`) | My Reports opens a prefilled Draft editor | Owner-only copy with independent image objects and audit. Disabled presets become pins with the original location text | N/A | Existing Reports and images tables | Go and Vitest coverage includes private lookup, disabled preset fallback, rollback, retention isolation, and navigation. |
| Ticket-targeted Report (`UC-RPT-005`) | Live API | Validates the advisory Active Ticket hint on submission | No-op triage hook | Existing Report hint column and FK | Vitest verifies the live UUID is submitted, and PostgreSQL tests verify backend validation |
| Multi-Dimensional Feedback (`UC-FBK-001`) | Live API | Submit-once binary verdict cards, progressive reason pills, confirmation, optional comment, public CSAT and private receipt | N/A | Goose migration converts legacy scores and backfills OTHER | PostgreSQL and Vitest cover immutability, receipts, migration, and privacy. See [ADR 0015](decisions/0015-binary-feedback-and-dissatisfaction-reasons.md) and [ADR 0016](decisions/0016-immutable-feedback-submission.md) |
| Major Event Email Notifications (`UC-NOT-001`) | N/A | Transactional snapshot outbox, opening-only private thread mail, department progress mail, inline evidence on progress and resolution, and configurable SMTP with local Mailpit | N/A | Applied in verification | PostgreSQL coverage includes recipient eligibility, ordered completion evidence, snapshots, and retries |
| 30-Day Retention Purge (`BR-RET-001`..`002`) | N/A | Startup and daily maintenance with audited post-commit object deletion | N/A | Partial retention indexes applied | PostgreSQL cutoff, status preservation, FK cascade, and object cleanup tests pass |
| System & Department Analytics (`UC-ADM-005`, `UC-DEP-004`) | Live API | Department-scoped and administrator reads with distinct metrics, overall CSAT and anonymous dissatisfaction reasons | N/A | Applied in verification | Verified with PostgreSQL, OpenAPI, and Vitest |

---

## 3. Known Prototype Gaps & Migration Tasks

1. **Closed in Phase 8:** Removed the browser store and IndexedDB persistence, mock AI, and simulation controls. See [ADR 0006](decisions/0006-web-api-integration.md).
2. **Live Google OAuth:** Configure the public callback and credentials using [ADR 0003](decisions/0003-identity-session-and-auth-provider.md). The live admin workspace shows an analytics overview, read-only retention counts, and audit history. Public and Department filters use the live master data client.

---

## 4. Recommended Implementation Roadmap (Vertical Slices)

1. **Phase 0–1 — Platform and Identity:** Implemented in the API. See [ADR 0003](decisions/0003-identity-session-and-auth-provider.md).
2. **Phase 2 — Master Data:** Categories, departments, and campus locations support live administration and active-only public reads.
3. **Phase 3 — Media Pipeline:** Implemented staged PNG/JPEG uploads, server-side EXIF stripping, private MinIO-backed storage, typed Web client, and hourly cleanup for expired staged images and sessions. See [ADR 0004](decisions/0004-media-storage-and-exif-stripping.md).
4. **Phase 4 — Report Lifecycle:** Implemented Draft, Submit, Edit, Cancel, version increments, and 30-day retention. The image foreign key and visibility resolver are wired, and authenticated Reporter screens use the live report and media APIs.
5. **Phase 5 — Manual Reviewer Triage & Core Tickets:** Implemented manual confirmation, linking, rejection, read-only linked Confirmed Reports, and department replacement with live Reviewer screens, transaction locking, and Swagger. Ticket re-evaluation remains an extension hook on `confirm-existing`.
6. **Phase 6 — Ticket Operations & Public Read:** Live Department operations, multi-department auto-resolution, public activity evidence, Public Read, Mark Affected, and ticket-targeted Report submission. AI analysis, matching, and Ticket re-evaluation (`UC-AI-001`..`003`, planned ADR `0005`) are tracked separately.
7. **Phase 7 — Threads, Feedback, Email & Analytics:** Implemented and verified private threads, feedback on resolved Tickets, Major Event Email, and live system and department analytics.
8. **Phase 8 — Frontend Integration & E2E Verification:** Live `/api/v1/*` integration is complete and development fallbacks are retired ([ADR 0006](decisions/0006-web-api-integration.md)). Verify releases with unit, integration, contract, and browser tests plus `make check`, `make smoke`, and `make smoke-outage`.

---

## 5. Open Specification Decisions

Track resolution of the remaining open points from [docs/business-rules.md](business-rules.md#21-open-specification-points-tracked-from-freeze-1):

- [x] Feedback uses `speed`, `quality`, `communication`, and `overall`.
- [x] Email retries after one and five minutes, with a maximum of three failed attempts.
- [x] Public Ticket Detail shows a response count, headline average, and four dimension meters.
- [ ] Decide long-term retention policy for `REJECTED` Reports.
- [ ] Confirm asynchronous storage cleanup policy when `DRAFT`/`CANCELLED` Reports purge at 30 days.
- [ ] Confirm exact responsive card grid breakpoints for tablet/mobile (desktop fixed at 5/row).

ADR 0020 adds private image attachments, session markers, metadata-only opening mail, and storage-first thread retention after resolution.

### Group 1 Phase 3

Reviewer Move and Batch Split support recovery from misassigned Confirmed Reports, with last-Report Merge handoff, optional AI Preview, refreshed AI context, and owner reassignment notifications. Move and Split Preview enforce Separation of Duties before checking final status. Reassignments supersede unsent owner emails transactionally, and reviewers can refresh stale membership and inspect suggested categories and departments before applying AI advice. See [ADR 0023](decisions/0023-reviewer-move-and-batch-split-reports.md).

The Reviewer Ticket workspace groups Confirmed Report metadata, evidence, and actions. Move shows the source and selected destination side by side on wider screens, with fixed dialog actions, a searchable paginated destination picker, and an independent advisory shortlist from `GET /api/v1/reviewer/tickets/:ticketId/reports/:reportId/move-candidates`. Manual destination search loads when opened. Missing or invalid AI evidence leaves manual search available, and source conflicts close the dialog and refresh the Ticket. Department management shows current assignments and completion status by default, with a searchable edit mode that previews and confirms automatic resolution. Split shows live report counts, the location selected for the new Ticket, and an optional AI preview alongside the manual form.

Reviewer Detach and Reject supports immediate Report retraction from Active Tickets and explicitly confirmed voiding of empty Tickets. Detachment supersedes unsent confirmation and reassignment emails. Dismissing a concurrent last-Report confirmation prompt reloads the Ticket. See [ADR 0024](decisions/0024-reviewer-detach-reject-and-void-active-ticket.md).
