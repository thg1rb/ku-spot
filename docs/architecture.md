# KU Spot — System Architecture & Technical Specification

This document defines the service topology, Go modular monolith boundaries, authentication/session strategy, media/EXIF pipeline, AI triage integration, background jobs, and error handling conventions for **KU Spot**.

---

## 1. System Topology

```mermaid
flowchart LR
  Browser["Web Browser (Mobile / Desktop)"] --> Web["apps/web (Next.js 16 / React 19)"]
  Web -->|HTTP JSON /api/v1| API["apps/api (Go 1.26 / Fiber v3)"]
  API -->|SQL via GORM + Goose| DB[("PostgreSQL 18.7")]
  API -->|HTTP JSON /v1/triage/* + X-API-Key| AI["apps/ai (FastAPI / Python 3.14)"]
  AI -->|Pluggable Provider Boundary| LLM["Gemini Multimodal LLM & Embeddings API"]
  API -->|Auth Provider Boundary| Auth["Google OAuth 2.0 (@ku.th) / Future Providers"]
  API -->|Storage Adapter| Storage["Object Storage (EXIF-stripped Images)"]
  API -->|Email Adapter| Mail["SMTP / Email Delivery Provider"]
```

### Service Responsibilities

| Service | Owns | Must Never Do |
| --- | --- | --- |
| **`apps/web`** | UI rendering, authenticated campus routes, interactive Leaflet campus map, client validation, `/api/health` readiness proxy. | Connect directly to PostgreSQL or AI Gateway; enforce security/Separation-of-Duties client-side only; expose PII on public pages. |
| **`apps/api`** | System of Record, authentication & session management, RBAC & Separation of Duties, state machines, EXIF stripping, media storage orchestration, candidate shortlisting for AI, audit logging, retention jobs, email dispatch, analytics queries. | Run `gorm.AutoMigrate`; allow AI failure to fail report submission; expose private fields in public DTOs. |
| **`apps/ai`** | Stateless pluggable AI Triage & Embedding Gateway (`contracts/ai-triage.v1.yaml`): optional report rephrasing, multimodal category classification, deterministic severity, keyword extraction, report/ticket embedding vectors, and multi-report Ticket synthesis. | Connect directly to PostgreSQL; mutate operational Tickets/Reports; auto-confirm/reject/resolve; auto-upgrade severity purely from report count. |

---

## 2. Go API Modular Monolith (`apps/api`)

Business capabilities live under `apps/api/internal/modules/<module-name>/` with clean hexagonal layers:

```text
internal/modules/<module-name>/
├── domain/                   # Pure Go: entities, value objects, state machines, domain errors (0 framework imports)
├── application/              # Use cases, transaction coordination, consumer-defined repository/port interfaces
└── adapters/
    ├── inbound/http/         # Fiber v3 handlers, request DTO validation, domain-error -> HTTP mapping
    └── outbound/postgres/    # GORM persistence models & domain mappers
```

### Canonical Module Map

| Module | Owned Responsibilities | Key Tables |
| --- | --- | --- |
| `identity` | Auth callback, session issuance/validation, user provisioning, Username updates (`UC-AUTH-001`, `UC-USR-001`), Admin user/role management (`UC-ADM-001`). | `users`, `user_roles`, `sessions` |
| `masterdata` | Categories, Departments, Campus Locations CRUD & soft-disable (`UC-ADM-002`..`004`). | `categories`, `departments`, `campus_locations` |
| `media` | Upload validation (`.png`/`.jpg`/`.jpeg`, ≤10 MB, 1–5/report), EXIF stripping, object storage adapter, API-mediated image serving, purge cleanup. | `report_images`, `activity_evidence_images` |
| `reports` | Draft save/resume, Report submission, Pending edit (`version++`), Cancel, AI analysis orchestration & storage (`UC-RPT-001`..`005`, `UC-AI-001`..`002`). | `reports`, `ai_analysis_runs`, `ticket_candidates` |
| `review` | Incoming queue, optimistic-lock Confirm (Existing/New Ticket), Reject with reason, Ticket AI re-evaluation approval (`UC-REV-001`..`004`, `UC-AI-003`). | Coordinates `reports` + `tickets` |
| `tickets` | Public Feed/Search/Filter/Map, Ticket Detail, Status transitions (`Start`, `Resume`), Multi-Department management, completion & undo, Auto-`RESOLVED`, Public Activity Timeline, `Mark Affected` (`UC-PUB-*`, `UC-MAP-001`, `UC-DEP-001`..`003`, `UC-DEP-005`, `UC-TKT-001`..`004`, `UC-REV-006`, `UC-AFF-001`). | `tickets`, `ticket_department_assignments`, `ticket_ai_reevaluations`, `ticket_affected_users`, `public_activity_events` |
| `threads` | Private Additional Information Thread (`UC-THR-001`, `UC-THR-002`) with strict participant authorization. | `thread_messages`, `thread_message_images` |
| `feedback` | Immutable feedback submission, private receipt, and aggregate calculation (`UC-FBK-001`). | `feedback_submissions`, `feedback_dissatisfaction_reasons` |
| `analytics` | System-wide and Department-scoped KPI & time-metric read models (`UC-ADM-005`, `UC-DEP-004`). | Read-only SQL queries across core tables |
| `audit` | Append-only audit log writer & query port (`BR-AUD-003`..`009`). | `audit_logs` |
| `notifications` | Major Event Email formatting, recipient resolution (Reporters only), delivery log (`UC-NOT-001`). | `email_notification_logs` |

### Cross-Module Interaction Rules

* Wire all module constructors explicitly in `internal/bootstrap/`.
* Modules communicate across boundaries via narrow Go interfaces (application ports) or shared transaction helpers — **never** by importing another module's `adapters/outbound/postgres/` GORM structs.
* Multi-entity mutations (e.g., Confirm Report → Create/Attach Ticket → Append Public Activity → Append Audit Log) execute inside a single PostgreSQL transaction.
* **Ticket-Level Row Locking (`SELECT ... FOR UPDATE`):** Because PostgreSQL defaults to `READ COMMITTED`, any transaction that modifies a Ticket's status, Responsible Departments (`UC-REV-006`, re-evaluation apply), department completion (`UC-DEP-003`), or `reevaluation_revision` (`UC-REV-002`) MUST first acquire a row lock on the target Ticket (`SELECT ... FROM tickets WHERE id = $1 FOR UPDATE`). This serializes concurrent requests on the same Ticket, guarantees that simultaneous department completions or removals always observe the prior committed update and trigger Auto-`RESOLVED` (`BR-DEP-003`, `BR-DEP-007`), and ensures `AUTO_RESOLVED` activity + `RESOLVED` email are emitted **at most once**.

---

## 3. Authentication, Sessions & Authorization

* **Pluggable Provider Boundary (`BR-AUTH-001`, `BR-AUTH-004`):** Define the `AuthProvider` port in identity application and implement it in `internal/adapters/auth/` returning normalized external identity claims (`provider`, `provider_subject_id`, `email`, `email_verified`, `hosted_domain`, `real_name`, `avatar_url`).
  * **Initial MVP Provider:** **Google OAuth 2.0** restricted to `@ku.th` (`hosted_domain == "ku.th"`).
  * **Future Extensibility:** Designed behind the `AuthProvider` port so additional providers (such as KU-ALL SSO or another OIDC/SAML provider) can be plugged in with zero changes to `domain/` or business modules.
* **Session Transport:** HTTP-only, `Secure` (in production), `SameSite=Lax` signed session cookie managed by `apps/api` (proxied or same-site with `apps/web`). The database stores only the token hash, checks expiry and revocation, and loads current access for every authenticated request. Campus read and write routes require a valid active session. The cookie is scoped to `/api/v1`. The Web shell checks the session before mounting campus screens. See [ADR 0033](decisions/0033-authenticated-campus-read-access.md). See [ADR 0003](decisions/0003-identity-session-and-auth-provider.md).
* **Defense-in-Depth RBAC & Separation of Duties:**
  1. HTTP middleware enforces authentication and coarse role membership.
  2. Application/Domain layer enforces resource-level invariants:
     * `ADMINISTRATOR` is exclusive (`len(roles) == 1`, `department_id == nil`) and blocked from operational actions (`BR-ROLE-002`, `BR-ROLE-007`).
     * `DEPARTMENT_STAFF` has exactly one `department_id` and may act only on Tickets assigned to that department (`BR-ROLE-003`).
     * **Separation of Duties (`BR-ROLE-004`, `BR-ROLE-005`):** Before any Reviewer or Department operational action, verify `actor.id != report.reporter_id` (for Reports) and `actor.id NOT IN (SELECT reporter_id FROM reports WHERE ticket_id = :ticketId AND status = 'CONFIRMED')` (for Tickets).

---

## 4. Media Upload, Storage & EXIF Stripping

* **Constraints (`BR-RPT-003`..`005`):** `1–5` images required at submission; each file `≤ 10 MB`; accept only verified PNG/JPEG magic bytes (`.png`, `.jpg`, `.jpeg`). No video files in MVP.
* **EXIF Stripping:** `apps/api` verifies PNG/JPEG signatures, checks dimensions before decoding (10,000 px per axis and 40 million pixels total), applies JPEG EXIF orientation, and re-encodes every uploaded image **before** persisting to object storage so GPS, camera model, timestamps, and author metadata never reach storage or public responses.
* **Staged Upload & Transactional Binding Lifecycle:**
  1. `POST /api/v1/media/report-images` validates format/size, strips EXIF, writes the object to storage, and inserts a staged `report_images` row with `report_id = NULL`, `uploaded_by = actor.id`, and `expires_at = NOW() + 24 hours`.
  2. While `report_id IS NULL`, only `uploaded_by` may preview it before `expires_at` (`GET /api/v1/media/report-images/:imageId`). Report and activity image reads return `401 UNAUTHENTICATED` for missing, invalid, expired, or inactive sessions. Missing, expired, and inaccessible images return `404 NOT_FOUND` to authenticated readers.
  3. On Draft save/update (`POST /reports/drafts` and `PATCH /reports/:id/draft`), direct submit (`POST /reports`), Draft submit (`POST /reports/:id/submit`), or Pending edit (`PATCH /reports/:id`), `apps/api` verifies inside the **same SQL transaction** that every referenced `imageId` belongs to `actor.id` AND is either staged (`report_id IS NULL` and not expired) or already attached to that same `report.id`, then binds `report_id = report.id`, sets `sort_order`, and clears `expires_at = NULL`.
  4. Once attached, image read authorization inherits the parent Report's visibility (`DRAFT`/`CANCELLED`: owner only; `PENDING_REVIEW`/`REJECTED`: owner + active `REVIEWER`; `CONFIRMED`: any active campus user).
* **Storage Adapter (`internal/adapters/storage/`):** Activity evidence follows the same staging lifecycle with Department Staff upload access, binding to a public activity in the Ticket transaction, and access by active campus users after binding. Staged previews return `404 NOT_FOUND` to authenticated users other than the uploader. The API uses `422 VALIDATION_ERROR` for invalid evidence bindings, including foreign IDs. Hourly maintenance purges expired staged evidence. A private S3-compatible bucket sits behind the `ObjectStore` port. Compose builds and runs pinned upstream MinIO, and deployed environments can use a private S3-compatible service. The API authorizes all image reads. See [ADR 0004](decisions/0004-media-storage-and-exif-stripping.md).
* **Purge Cleanup:**
  * Hourly by default, cleanup deletes expired staged images (`report_id IS NULL AND expires_at <= NOW()`) and their storage objects. Failed object deletion rolls back the batch for retry. Identity cleanup deletes expired sessions and sessions revoked for at least 24 hours.
  * When the 30-day retention job purges `DRAFT` or `CANCELLED` Reports (`BR-RET-001`..`002`), delete orphaned media objects asynchronously after DB deletion commits.

---

## 5. AI Triage & Re-evaluation Pipeline (`apps/api` ↔ `apps/ai`)

Canonical OpenAPI schema: [contracts/ai-triage.v1.yaml](../contracts/ai-triage.v1.yaml). Integration rules: [contracts/ai-gateway.md](../contracts/ai-gateway.md).

1. **Bounded Timeout & Non-Blocking Submit (`BR-GEN-008`, `BR-AI-020`):**
   * `POST /reports/:id/submit` persists `PENDING_REVIEW` first in PostgreSQL, then triggers `POST /v1/triage/analyze` (authenticated with `X-API-Key`, bounded context timeout e.g., `20s`) to obtain advisory category classification, deterministic severity, keywords, and a unit-length **report embedding vector**.
   * If `apps/ai` times out, returns `4xx`/`5xx`, or is unreachable, `apps/api` records `ai_analysis_runs(status = 'FAILED', error_message = ...)` and writes an audit entry. The Report stays `PENDING_REVIEW` and Reviewers can triage manually immediately.
2. **Backend-Computed Duplicate Matching (`BR-AI-001`..`005`, [ADR 0005](decisions/0005-ai-triage-and-similarity.md)):**
   * AI severity details are advisory. On a Reviewer decision, `apps/api` computes operational severity from the four verified factors under Campus Default and stores the score, safety override result, and policy on the Ticket ([ADR 0027](decisions/0027-factor-based-severity-assessment.md)). Confirm-existing records the Report assessment in its confirmation audit and preserves the target Ticket snapshot.
   * Using the report embedding vector and keywords returned by `apps/ai`, `apps/api` queries PostgreSQL for **Active Tickets only** (`status IN ('CONFIRMED', 'IN_PROGRESS', 'WAITING_INFORMATION')`) joined with `ticket_embeddings` (capped at 500 active candidates), scores candidates using the 3-signal hybrid formula (`0.45 * rescaled_cosine + 0.40 * keyword_overlap + 0.15 * location_proximity` with `rescaled_cosine = clamp((cosine_similarity - 0.70) / 0.30, 0, 1)`, `0–100%`, no recency penalty; candidates `>= 40.0%` capped at top 3, `MATCHED` at `>= 65.0%`). Canonical model representations (keywords, report embeddings, suggested category/severity) are stored on `ai_analysis_runs`, while similarity match fields are computed on-demand in memory per [ADR 0005](decisions/0005-ai-triage-and-similarity.md). Whenever a Reviewer opens a specific Report (`GET /api/v1/reviewer/queue?reportNumber=...`) or confirms it (`confirm-new`/`confirm-existing`) and its active `COMPLETED` run has a stored report embedding vector, `review.Service` calculates `MatchActiveTickets` in memory against current `ticket_embeddings` so newly created or resolved Tickets are reflected immediately.
   * The Reviewer Move picker reuses the same score and bounded Active pool for a Confirmed Report with a fresh completed run and stored embedding. The read-only endpoint excludes the Source Ticket and all Tickets reported by the caller before selecting up to five results, then hydrates the Reviewer summaries. Manual destination search works independently of this shortlist.
3. **Edit Re-analysis (`UC-AI-002`):** Editing a `PENDING_REVIEW` Report marks all prior `ai_analysis_runs` for that Report `is_outdated = true`, increments `report.version`, and triggers a fresh `/v1/triage/analyze` run tagged with the new `report_version`.
4. **Ticket Embedding Sync & Re-evaluation (`UC-AI-003`):**
   * Whenever a Reviewer confirms a new Ticket or attaches a Confirmed Report to an Existing Active Ticket, `apps/api` dispatches a non-blocking post-commit `POST /v1/triage/embed-ticket` call to refresh the Ticket's weighted-blend vector (`0.6 * summary_vector + 0.4 * centroid(report_embeddings)`) and aggregated keywords in `ticket_embeddings`.
   * Inside the locked transaction (`FOR UPDATE` on `tickets`) for `UC-REV-002`, `UC-REV-009`, and `UC-REV-010` (changes to Confirmed membership on existing Active Tickets), `apps/api` increments `tickets.reevaluation_revision`, marks prior unreviewed `ticket_ai_reevaluations` rows `is_outdated = true`, and inserts a new `ticket_ai_reevaluations(status = 'PENDING', ticket_revision = <new_revision>)` row before committing.
   * After commit, `apps/api` invokes `POST /v1/triage/summarize-ticket` on `apps/ai` with all Confirmed Reports (and report embeddings) for that revision. On success, that specific row transitions to `status = 'COMPLETED'`; on timeout/error/outage, it transitions to `status = 'FAILED'` with `error_message` while **preserving** the already-confirmed Report and existing Ticket data intact (never rolling back).
   * When a Reviewer manually edits final Ticket text without full LLM synthesis, `apps/api` calls `POST /v1/triage/embed-ticket` to refresh the weighted-blend Ticket vector (`0.6 * summary_vector + 0.4 * centroid(report_embeddings)`).
   * Because out-of-order AI responses update only their own `reevalId` and older runs are bound to an older `ticket_revision` (`is_outdated = true`), a slower earlier run can never supersede a newer revision.
   * Applying a re-evaluation (`POST /api/v1/reviewer/tickets/:ticketId/reevaluations/:reevalId/apply`) locks the Ticket row `FOR UPDATE`, verifies Active Ticket, Ticket-level Separation of Duties, `status == 'COMPLETED'`, `is_reviewed == false`, and **`is_outdated == false && ticket_revision == ticket.reevaluation_revision`** (returning `409 STALE_REEVALUATION` otherwise), and applies any department changes using the exact `UC-REV-006` completion-preservation + Auto-`RESOLVED` logic (`BR-DEP-005`..`007`).
   * For Move, Split, and Detach and Reject, refresh the embeddings of affected surviving Tickets after commit. Embedding persistence checks the captured re-evaluation revision under a Ticket row lock, so a delayed response cannot overwrite a newer Confirmed membership snapshot.

---

## 6. Background Jobs & Notifications

* **30-Day Retention Purge (`BR-RET-001`..`003`):** The `apps/api` job runs at startup and daily thereafter. It deletes in bounded transactions:
  * `reports` where `status = 'DRAFT' AND created_at <= NOW() - INTERVAL '30 days'`
  * `reports` where `status = 'CANCELLED' AND cancelled_at <= NOW() - INTERVAL '30 days'`
  * Writes a `RETENTION` audit log summary and cleans up associated storage objects.
* **Private Thread Retention:** Resolution wakes the storage-first purger after commit. Startup and interval sweeps retry retained rows. Interval sweeps also clean up expired unbound uploads. Image staging commits an immediately expired reservation, uploads outside the ticket transaction, and rechecks write access before activation. Retention keeps recent reservations for one minute so a failed or interrupted upload stays discoverable for cleanup. A merge preserves recent source reservations as expired rows on the target until retention can remove them. Authenticated media routes enforce ticket status and participant eligibility before serving images.
* **Live Private Threads:** The SSE route uses a per-user cap and lazy single-instance rooms. After-commit signals prompt session and permission checks and ordered database catch-up. The Next.js proxy preserves streamed chunks and uses the browser cancellation signal without its standard 30-second timeout. See [ADR 0030](decisions/0030-live-private-thread-sse.md).
* **Major Event Email Dispatch (`UC-NOT-001`, `BR-NOT-001`..`006`):**
  * Confirmation and rejection target the Report owner. Confirmation delivery verifies that the Report is still Confirmed on the referenced Ticket. Reassignment snapshots target each moved Report’s active owner and delivery verifies the current destination and recipient address. Thread openings, progress updates, and resolution target distinct active Confirmed Reporters. Access and address are rechecked before each delivery attempt for these Ticket updates. Opening mail includes Ticket reference, opener role or department, timestamp, and a private link.
  * The outbox stores event-time snapshots. Delivery renders plain text and escaped HTML from embedded Go templates and sends through a configurable provider. Progress and resolution snapshots contain lightweight public evidence references. Resolution uses each currently assigned Department’s current completion and excludes evidence from superseded completions. Undo queues no email. Delivery loads bound images, downsizes them with Go’s standard library, and embeds them with MIME CID. Plain text and images that exceed the time or byte budget use public preview links. Mailpit is available in dev Compose. SMTP supports STARTTLS, implicit TLS, and credential-free local plaintext.
  * Subject prefixed with `[KU Spot] `. Pending rows in `email_notification_logs` commit with the operational transition. Detaching and rejecting a Report from a surviving Ticket terminally fails its unsent confirmation and reassignment emails. Voiding an Active Ticket retains sent snapshots and terminally fails unsent Ticket rows, clearing their Ticket references. SMTP starts after commit. The worker retries transient failures after one and five minutes, up to three failed attempts, and records a sanitized error. Startup and minute maintenance recover pending work. Rendering and delivery failures leave the committed transition intact. See [ADR 0013](decisions/0013-email-thread-initial-only-progress-updates-and-inline-evidence-images.md).

---

## 7. HTTP Error Envelope & Status Code Convention

All `/api/v1/*` business API error responses use one consistent JSON structure (operational probes `/healthz` and `/readyz` use their dedicated probe payloads documented in [contracts/api-v1.md](../contracts/api-v1.md#2-health--readiness-implemented-in-bootstrap)):

```json
{
  "error": {
    "code": "STALE_REPORT_VERSION",
    "message": "Report was updated by the reporter while under review. Reload the latest version before confirming or rejecting.",
    "details": {
      "expectedVersion": 1,
      "currentVersion": 2
    },
    "requestId": "req_01J..."
  }
}
```

| HTTP Status | Standard Error Codes (`/api/v1/*`) | Typical Trigger |
| --- | --- | --- |
| `400` | `INVALID_REQUEST`, `INVALID_MEDIA_FORMAT`, `MEDIA_TOO_LARGE` | Malformed JSON, unsupported file type, raw or sanitized image exceeds 10 MiB |
| `401` | `UNAUTHENTICATED` | Missing, invalid, expired, or inactive session on an authenticated endpoint |
| `403` | `FORBIDDEN`, `SEPARATION_OF_DUTIES_VIOLATION`, `ADMIN_NON_OPERATIONAL`, `THREAD_ACCESS_DENIED` | Role check failed, self-review/self-operate attempt, Admin trying operational action, non-participant accessing Thread |
| `404` | `NOT_FOUND` | Unknown entity ID or unauthorized private record hidden as not found |
| `413` | `PAYLOAD_TOO_LARGE` | HTTP body exceeds 12 MiB or raw/decoded JSON exceeds 4 MiB |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Endpoint receives an unsupported media type or content encoding |
| `409` | `STALE_REPORT_VERSION`, `STALE_REEVALUATION`, `LAST_REPORT_USE_MERGE`, `LAST_REPORT_REMAINING_REQUIRED`, `CONFIRM_VOID_REQUIRED`, `TRANSITION_FORBIDDEN`, `TICKET_IS_FINAL`, `THREAD_READ_ONLY`, `USERNAME_TAKEN`, `ALREADY_COMPLETED` | Optimistic lock mismatch (`BR-RPT-012`), stale/outdated AI re-evaluation apply, removal of the last Confirmed Report by Move or Split, missing explicit consent to void the Ticket, invalid state transition, mutating Final (`RESOLVED`) Ticket, posting to Thread outside `WAITING_INFORMATION`, duplicate username |
| `422` | `VALIDATION_ERROR`, `LOCATION_UNAVAILABLE`, `REJECTION_REASON_REQUIRED`, `CATEGORY_UNAVAILABLE`, `DEPARTMENT_UNAVAILABLE`, `DEPARTMENT_REQUIRED`, `EXCLUSIVE_ADMIN_CONFLICT`, `SINGLE_DEPARTMENT_LIMIT` | Missing mandatory domain fields or role/department constraint violation |
| `429` | `RATE_LIMITED` | Caller exceeded the per-user rate limit (e.g., AI text assistance requests) |
| `503` | `SERVICE_UNAVAILABLE` | Unexpected downstream outage on `/api/v1/*` business routes (not used by `/readyz`, which returns `{ "status": "unavailable", "checks": { ... } }`) |

---

The API request context defaults to 15 seconds. Media upload uses 25 seconds within the Web proxy’s 30-second deadline.

## 8. Key Libraries & Dependencies Registry

> **Maintenance Rule (Mandatory):** Whenever a new library or package is installed in **any service** (`apps/web`, `apps/api`, or `apps/ai`), update the corresponding table below in the same PR so AI agents and contributors always have an accurate architectural inventory.

### 8.1 Web (`apps/web` — `package.json`)

| Library | Version | Purpose |
| --- | --- | --- |
| `next` | `16.4.6` | App Router framework & server route handlers |
| `react` / `react-dom` | `19.3.1` | UI component runtime |
| `tailwindcss` / `@tailwindcss/turbopack` | `4.3.5` | CSS utility framework (`@theme` tokens) |
| `typescript` | `5.9.3` | Static type checking |
| `shadcn` / `radix-ui` / `class-variance-authority` / `cn` / `tw-animate-css` | `^4.23.0` / `^1.8.1` / `^0.7.1` / `^0.5.2` / `^1.4.0` | Accessible UI component primitives and variant styling |
| `lucide-react` | `^1.78.0` | Line iconography |
| `leaflet` / `react-leaflet` | `^1.9.4` / `^5.0.0` | Campus-aware interactive map and pin picker |
| `recharts` | `^3.8.0` | Flat operational/analytics charts |
| `sonner` | `^2.0.8` | Toast notifications |
| `jsdom` / `@testing-library/react` / `@testing-library/dom` | `28.1.0` / `16.3.2` / `10.4.1` | Browser DOM and user-facing component tests for the live identity UI |
| `vitest` | `^5.1.1` | Web unit and component tests |
| `eslint` / `eslint-config-next` | `^9` / `16.4.6` | Static linting |
| `prettier` / `eslint-config-prettier` | `^3.10.1` / `^10.1.8` | Automated code formatting (`apps/web`) and ESLint formatting conflict prevention |
| `@vitest/coverage-v8` | `5.1.2` | V8 coverage for the matching Vitest release |
| `eslint-plugin-sonarjs` | `4.2.3` | Advisory complexity and maintainability rules |
| `knip` | `6.53.0` | Advisory detection of unused files, exports, and dependencies |

### 8.2 Go API (`apps/api` — `go.mod`)

| Library | Version | Purpose |
| --- | --- | --- |
| `github.com/coreos/go-oidc/v3` | `v3.21.0` | Google ID token and JWKS verification |
| `golang.org/x/oauth2` | `v0.38.0` | OAuth authorization code and S256 PKCE exchange |
| `github.com/google/uuid` | `v1.6.0` | UUID validation and HTTP request identifiers |
| `github.com/jackc/pgx/v5` | `v5.10.0` | PostgreSQL driver and precise database constraint error mapping |
| `github.com/gofiber/fiber/v3` | `v3.7.0` | HTTP router, server, and middleware |
| `github.com/getkin/kin-openapi` | `v0.153.0` | OpenAPI parsing and validation in API tests |
| `github.com/gofiber/contrib/v3/swaggerui` | `v1.0.20` | Fiber Swagger UI HTML and embedded-spec integration |
| `github.com/swaggest/swgui` | `v1.8.9` | Embedded Swagger UI v5 browser assets |
| `github.com/vearutop/statigz` | `v1.4.0` | Serve embedded compressed Swagger UI assets |
| `github.com/go-openapi/jsonpointer` | `v0.22.5` | OpenAPI reference validation (indirect) |
| `github.com/go-openapi/runtime/server-middleware` | `v0.33.5` | Swagger UI rendering (indirect) |
| `github.com/go-openapi/swag/jsonname` | `v0.25.5` | JSON names for reference resolution (indirect) |
| `github.com/santhosh-tekuri/jsonschema/v6` | `v6.0.3` | Schema validation used by kin-openapi (indirect) |
| `go.yaml.in/yaml/v4` | `v4.0.0` | OpenAPI YAML decoding in kin-openapi (indirect) |
| `gopkg.in/yaml.v3` | `v3.0.1` | Embedded YAML parsing in Fiber Swagger UI (indirect) |
| `github.com/minio/minio-go/v7` | `v7.4.1` | Private S3-compatible object storage |
| `github.com/valyala/fasthttp` | `v1.80.0` | Fiber transport and bounded JSON body decompression |
| `github.com/cespare/xxhash/v2` | `v2.3.0` | S3 client hashing (indirect) |
| `github.com/dustin/go-humanize` | `v1.0.1` | S3 client byte and size formatting (indirect) |
| `github.com/klauspost/cpuid/v2` | `v2.4.0` | CPU feature detection for S3 client checksums (indirect) |
| `github.com/klauspost/crc32` | `v1.3.0` | S3 client CRC32 checksums (indirect) |
| `github.com/minio/crc64nvme` | `v1.1.1` | S3 client CRC64 checksums (indirect) |
| `github.com/minio/md5-simd` | `v1.1.2` | S3 client MD5 checksums (indirect) |
| `github.com/rs/xid` | `v1.6.0` | S3 client identifiers (indirect) |
| `github.com/zeebo/xxh3` | `v1.1.0` | S3 client XXH3 checksums (indirect) |
| `go.yaml.in/yaml/v3` | `v3.0.6` | S3 client YAML support (indirect) |
| `gopkg.in/ini.v1` | `v1.67.3` | S3 client INI configuration support (indirect) |
| `gorm.io/gorm` | `v1.31.2` | Persistence ORM inside `adapters/outbound/postgres/` only |
| `gorm.io/driver/postgres` | `v1.6.3` | PostgreSQL driver for GORM (`pgx/v5`) |
| `github.com/pressly/goose/v3` *(CLI via `Makefile`)* | `v3.30.1` | Explicit SQL schema migrations (`make migration-create`, `make migrate`) |
| `golangci-lint` *(CI / CLI via `.golangci.yml`)* | `v2` (`2.15.0`) | Go static analysis and linting (`errcheck`, `govet`, `ineffassign`, `staticcheck`, `unused`, `misspell`) |

### 8.3 AI Gateway (`apps/ai` — `pyproject.toml`)

| Library | Version | Purpose |
| --- | --- | --- |
| `fastapi` | `0.165.0` | HTTP API framework and Pydantic schema validation |
| `uvicorn` | `0.54.0` | ASGI server managing gateway lifecycle |
| `google-genai` | `>=3.6.1` | Official Google Gemini SDK for multimodal triage and semantic embeddings (`providers/gemini/`) |
| `hatchling` *(build backend)* | `1.33.0` | Python src-layout packaging (`ku_spot_ai`) |
| `pytest` *(dev)* | `>=9.2.0` | Automated Python unit and API contract test runner (`apps/ai/tests/`) |
| `httpx` *(dev)* | `>=0.28.1` | ASGI HTTP test client support for FastAPI tests |
| `ruff` *(dev)* | `>=0.17.6` | Fast Python linter, import sorter, and formatter (`ruff check` / `ruff format`) |
| `pytest-cov` | `7.1.0` | Python line and branch coverage with Cobertura export |
| `pyright` | `1.1.414` | Advisory Python 3.14 type checking |

### 8.4 Local quality infrastructure

`compose.quality.yaml` pins SonarQube Community Build
`26.12.0.136340-community`, PostgreSQL `18.7-bookworm`, and the SonarScanner
CLI image `12.5.0.4351_8.5.0`. The advisory Go audit uses golangci-lint
`2.15.0`. See [ADR 0026](decisions/0026-code-quality-sonarqube-and-audit-pipeline.md).

## Campus boundaries

Master data owns campus configuration and bounds. Identity owns profile campus and operational scopes. Application use cases authorize against incident campus and the actor’s operational scope before using campus-filtered repositories. PostgreSQL checks cross-record campus invariants independently. The AI Gateway remains stateless. The API sends the incident’s campus name and campus-local active department taxonomy. Analytics and audit distinguish campus-local views from the university-wide Global Administrator view. Reviewer access uses one campus and shares that campus with any Department Staff role on the account. Global and Campus Administrator governance follow separate scopes. See [ADR 0034](decisions/0034-multi-campus-support.md) and [ADR 0035](decisions/0035-admin-governance-and-single-campus-reviewer.md).
