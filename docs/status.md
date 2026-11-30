# KU Spot — Implementation Status & Roadmap

> **Maintenance Rule:** Update this file whenever a vertical slice moves state, a prototype mock is replaced with a live API integration, or an open specification point is resolved.

---

## 1. Current State by Component

| Component | Current Status | Reality Check |
| --- | --- | --- |
| **Infrastructure, Compose & CI** | **Ready (Compose, MinIO and Path-Filtered CI)** | `compose.yaml`, `compose.dev.yaml`, `Makefile`, `scripts/smoke.sh`, and path-filtered GitHub Actions CI (`.github/workflows/ci.yml`: 3 clean jobs `CI / Web`, `CI / API`, `CI / AI` with path-filtered checks, including PostgreSQL-backed API race tests for API and workflow changes) configured. Compose builds MinIO from pinned upstream source and provisions the private local S3 bucket through the API. |
| **`apps/web` (Next.js 16)** | **Phase 6 Public, Department & AI Matching integration** | Full UI prototype migrated to `apps/web` with App Router screens, Leaflet campus map, shadcn primitives, domain helpers (`src/lib/domain/`), and unit tests (`tests/*.test.ts`). Authentication, username settings, Admin Users, Audit Logs, and Master Data and authenticated Reporter and Reviewer screens use the Go API (including Reviewer AI similarity badges, `MATCHED` default tab, AI quick-select, and separated `เรื่องที่ AI แนะนำ` vs `เรื่องที่เปิดอยู่ทั้งหมด` candidate sections). Live sessions synchronize across tabs, and admin searches debounce requests while keeping visible results during refresh. Public Feed, Map, Ticket Detail, Report Detail, and Reporter Profile load live data without authentication. Live Department Staff use the scoped workspace and activity evidence uploader. |
| **`apps/api` (Go / Fiber v3)** | **Phase 0–6 core, AI Triage & Hybrid Matching implemented** | Health and readiness, Goose schema, record numbers, audit, Google OAuth sessions, profiles, and administrator user management are available. Identity writes enforce origin and media type. PostgreSQL integration tests cover session expiry and the requirement for every user to have at least one role at commit. Master Data provides auditable admin writes and an active-only public reference endpoint. Phase 3 adds staged media, orientation-preserving EXIF stripping, and expired image and session cleanup. Phase 4 adds the Reporter lifecycle (including reporter-authored `title` per ADR `0008`), attachment visibility, and 30-day persistence cleanup. The live rephrase endpoint provides per-user rate limiting and pin location resolution. Phase 5 adds the Ticket schema, manual Reviewer workspace and decisions, department replacement with immediate auto-resolution, target validation for Report submission, async `POST /v1/triage/analyze` persistence in `ai_analysis_runs` (with `latestAiRun` on report reads, `isOutdated` version tracking, and non-blocking `FAILED` fallback), async `POST /v1/triage/embed-ticket` persistence in `ticket_embeddings`, 3-signal hybrid Active-Ticket duplicate matching (`0.45/0.40/0.15`, persisted at triage time and dynamically recalculated on single-report open/confirm), and `?ids=` hydration on `/api/v1/reviewer/tickets`. Phase 6 adds Public Read, Mark Affected, Department operations, and staged activity evidence. Embedded Swagger UI covers all 54 documented operations. `make check-api` validates the OpenAPI schema and examples, checks route parity and operation metadata, and exercises documentation serving. |
| **`apps/ai` (Python / FastAPI)** | **Implemented (Ticket Severity + Multi-Dept Recommendation)** | Pluggable Gemini Triage & Embedding Gateway (`contracts/ai-triage.v1.yaml` `v1.3.0`: `/v1/triage/rephrase`, `/v1/triage/analyze`, `/v1/triage/summarize-ticket` with deterministic 4-factor ticket-level severity per `BR-AI-013` and multi-department recommendation per `BR-AI-010`, `/v1/triage/embed-ticket`, `X-API-Key` auth, unit-length vectors) with `pytest` suite (`apps/ai/tests/`) and cross-domain evaluation demo (`apps/ai/evaluation/demo_cross_domain.py`). |
| **Documentation & Contracts** | **Aligned to Freeze 1 + PR #2** | Root/scoped `AGENTS.md`, BRD, Business Rules (`BR-*`), Use Cases (`UC-*`), Architecture (including Dependency Registry), Data Model, Design System, Contracts (`api-v1.md`, `ai-triage.v1.yaml`, `ai-gateway.md`), ADRs, and Testing specs are synchronized. |

---

## 2. Feature Vertical Slice Matrix

| Slice | Web UI | Go API | AI Gateway | DB Migrations | End-to-End |
| --- | --- | --- | --- | --- | --- |
| Health & Readiness (`/healthz`, `/readyz`, `/api/health`) | Done | Done | Done | N/A | Verified |
| Auth & Username Profile (`UC-AUTH-001`, `UC-USR-001`) | Live API | Implemented | N/A | Applied in verification | Mock-provider and Web tests pass |
| Admin Users & Audit Logs | Live API | Implemented | N/A | Applied in verification | Mock-provider and Web tests pass |
| Master Data CRUD (`UC-ADM-002`..`004`) | Live admin screens validate forms before writes | Unchanged PATCH requests preserve timestamps and audit history | N/A | Applied in verification | Go unit, PostgreSQL integration, and Web tests cover validation and no-op edits |
| Public Master Data | Typed API client available | Implemented | N/A | Applied in verification | Live HTTP and PostgreSQL tests pass |
| Media Upload & EXIF Stripping (`BR-RPT-003`..`005`) | Live Reporter uploader stages images in MinIO. Development guests use DataURLs. | Staged uploads, EXIF stripping, 24-hour expiry, and Report-aligned attachment visibility | N/A | `report_images.report_id` foreign key applied | PostgreSQL visibility, live MinIO, and Web uploader tests pass. See [ADR 0004](decisions/0004-media-storage-and-exif-stripping.md). |
| Report Draft / Submit / Edit / Cancel (`UC-RPT-001`..`004`) | Live Reporter screens (with reporter `title` + AI Rephrase assistant) | Implemented with audit, versioning, `POST /api/v1/reports/rephrase`, and async `ai_analysis_runs` persistence | Live `/v1/triage/rephrase` & `/v1/triage/analyze` | `reports`, `add_report_title`, `ai_analysis_runs` applied | PostgreSQL lifecycle, AI rephrase, async AI analyze, and Vitest live Reporter flows pass. See [ADR 0008](decisions/0008-reporter-authored-report-title.md). |
| AI Triage, Embeddings & Ticket Synthesis (`UC-AI-001`..`003`) | Live AI Strip, `MATCHED` tab & separated candidate sections (`UC-AI-001`..`002`); re-evaluation apply (`UC-AI-003`) pending | Report analyze, `ticket_embeddings` async embed hook, and 3-signal Active-Ticket matcher (`UC-AI-001`..`002`) implemented; `summarize-ticket` re-evaluation (`UC-AI-003`) pending | **Done (PR #2)** | `ai_analysis_runs` & `ticket_embeddings` applied | Go unit, PostgreSQL matching/migration, and Vitest Reviewer AI matching tests pass. See [ADR 0005](decisions/0005-ai-triage-and-similarity.md). |
| Reviewer Triage, Optimistic Lock & Dept Edits (`UC-REV-001`..`006`) | Live Reviewer queue, separated AI recommendation strip, report decisions, and structured Ticket detail | Implemented with audited writes (including AI override auditing per `BR-AUD-005`), two-level SoD, stale-version checks, `latestAiRun` hydration + active-version `aiStatus` filtering on queue, and department replacement with Auto-RESOLVED | Post-commit no-op re-evaluation hook | Tickets, assignments, public events, `ai_analysis_runs`, and Report FKs applied in verification | Go unit tests, PostgreSQL decision, AI queue hydration/override audit, and resolution race tests, OpenAPI route parity, and Vitest live Reviewer flows pass |
| Public Feed, Search/Filter, Map, Ticket Detail, Report Detail and Profile (`UC-PUB-001`..`005`, `UC-MAP-001`) | Live API | Published Tickets and confirmed Reports only | N/A | Existing schema and Phase 6 affected/evidence migration | PostgreSQL privacy, username, and filter tests plus Vitest public flows pass |
| Department Operations & Multi-Dept Auto-Resolve (`UC-DEP-001`..`003`, `UC-TKT-001`, `003`, `004`) | Live API with evidence | Audited operations, row-locked auto-resolution, and a post-commit no-op notification hook | N/A | Activity evidence staging applied | PostgreSQL race tests cover simultaneous completion and completion during Reviewer removal. Vitest covers the staff workspace |
| Private Additional Info Thread (`UC-THR-001`..`002`) | Prototype Mock | Not Started | N/A | Not Started | Not Started |
| Mark Affected (`UC-AFF-001`) | Live API | Idempotent Active Ticket engagement with a separate affected count | N/A | `ticket_affected_users` applied | PostgreSQL and Vitest tests pass |
| Ticket-targeted Report (`UC-RPT-005`) | Live API | Validates the advisory Active Ticket hint on submission | No-op triage hook | Existing Report hint column and FK | Vitest verifies the live UUID is submitted, and PostgreSQL tests verify backend validation |
| Multi-Dimensional Feedback (`UC-FBK-001`..`002`) | Prototype Mock | Not Started | N/A | Not Started | Not Started |
| Major Event Email Notifications (`UC-NOT-001`) | Prototype Log | Not Started | N/A | Not Started | Not Started |
| 30-Day Retention Purge (`BR-RET-001`..`002`) | N/A | Startup and daily maintenance with audited post-commit object deletion | N/A | Partial retention indexes applied | PostgreSQL cutoff, status preservation, FK cascade, and object cleanup tests pass |
| System & Department Analytics (`UC-ADM-005`, `UC-DEP-004`) | Prototype Mock | Not Started | N/A | Not Started | Not Started |

---

## 3. Known Prototype Gaps & Migration Tasks

1. **Browser-only persistence & mock AI in `apps/web`:** `PrototypeStore.tsx`, `prototypeDatabase.ts`, `DemoSimulationBar.tsx`, and `mockAiService.ts` must be replaced incrementally via a typed HTTP API client in `apps/web/src/lib/api/` (tracked under planned ADR `0006`).
2. **Live Google OAuth:** Configure the public callback and credentials using [ADR 0003](decisions/0003-identity-session-and-auth-provider.md). The live admin overview shows Audit Logs. Analytics and retention controls remain in the development demo. Public and Department filters use the live master data client.

---

## 4. Recommended Implementation Roadmap (Vertical Slices)

1. **Phase 0–1 — Platform and Identity:** Implemented in the API. See [ADR 0003](decisions/0003-identity-session-and-auth-provider.md).
2. **Phase 2 — Master Data:** Categories, departments, and campus locations support live administration and active-only public reads. Operational prototype screens still use seed references.
3. **Phase 3 — Media Pipeline:** Implemented staged PNG/JPEG uploads, server-side EXIF stripping, private MinIO-backed storage, typed Web client, and hourly cleanup for expired staged images and sessions. See [ADR 0004](decisions/0004-media-storage-and-exif-stripping.md).
4. **Phase 4 — Report Lifecycle:** Implemented Draft, Submit, Edit, Cancel, version increments, and 30-day retention. The image foreign key and visibility resolver are wired, and authenticated Reporter screens use the live report and media APIs.
5. **Phase 5 — Manual Reviewer Triage & Core Tickets:** Implemented manual confirmation, linking, rejection, correction, and department replacement with live Reviewer screens, transaction locking, and Swagger. AI triage recommendations and Major Event Email remain extension hooks.
6. **Phase 6 — Ticket Operations & Public Read:** Live Department operations, multi-department auto-resolution, public activity evidence, Public Read, Mark Affected, and ticket-targeted Report submission. AI analysis, matching, and Ticket re-evaluation (`UC-AI-001`..`003`, planned ADR `0005`) are tracked separately.
7. **Phase 7 — Threads, Feedback, Email & Analytics:** Implement private threads, feedback on resolved Tickets, Major Event Email, and system and department analytics.
8. **Phase 8 — Frontend Integration & E2E Verification:** Migrate the remaining screens to live `/api/v1/*` endpoints (planned ADR `0006`). Run unit, integration, contract, Playwright E2E, `make check`, `make smoke`, and `make smoke-outage`.

---

## 5. Open Specification Decisions

Track resolution of the remaining open points from [docs/business-rules.md](business-rules.md#21-open-specification-points-tracked-from-freeze-1):

- [ ] Finalize Feedback Rating Dimension names (prototype default: `speed`, `quality`, `communication`, `overall`).
- [ ] Define Email retry and delivery failure policy.
- [ ] Confirm Public Aggregate Feedback display format on Ticket Detail.
- [ ] Decide long-term retention policy for `REJECTED` Reports.
- [ ] Confirm asynchronous storage cleanup policy when `DRAFT`/`CANCELLED` Reports purge at 30 days.
- [ ] Confirm exact responsive card grid breakpoints for tablet/mobile (desktop fixed at 5/row).
