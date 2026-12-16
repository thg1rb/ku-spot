# Web ↔ Go API Contract (`/api/v1`)

This document defines the HTTP contract between `apps/web` and `apps/api`. All timestamps use ISO 8601 UTC (`RFC3339`), JSON fields use `camelCase`, and enums match [docs/data-model.md](../docs/data-model.md).

---

## 1. Conventions

* **Base Path:** `/api/v1` (except operational health endpoints `/healthz` and `/readyz`).
* **Request ID:** Responses include `X-Request-Id`. Errors include the same value as `error.requestId`.
* **Auth:** HTTP-only session cookie (`ku_spot_session`). Campus reads and writes require an active session and return `401 UNAUTHENTICATED` for missing, invalid, expired, or inactive sessions. Private thread media uses the separate 404 contract below.
* **Pagination Envelope:**
  ```json
  {
    "items": [],
    "pagination": { "page": 1, "pageSize": 25, "totalItems": 120, "totalPages": 5 }
  }
  ```
  Supported `pageSize` values for Public Feed: `25`, `50`, `100` (`BR-PUB-006`).
* **Standard Error Envelope:** Defined in [docs/architecture.md](../docs/architecture.md#7-http-error-envelope--status-code-convention).

---

## 2. Health & Readiness (Implemented in Bootstrap)

> **Operational Probe Contract:** `/healthz` and `/readyz` intentionally use lightweight probe JSON rather than the `/api/v1/*` error envelope. `apps/web/src/app/api/health/route.ts` and `scripts/smoke.sh` parse `status`, `checks.db`, and `checks.ai` directly — keep both `200` and `503` payloads synchronized if ever changed.

| Method & Path | Auth | Headers | Response Payloads |
| --- | --- | --- | --- |
| `GET /healthz` | Public | — | `200`: `{"status":"ok"}` |
| `GET /readyz` | Public | `Cache-Control: no-store` | Checks PostgreSQL connectivity (`SELECT 1`), verifies all SQL migrations shipped with the API build are applied in Goose history, and checks the AI Gateway (`/healthz`) under a `2s` timeout. A missing Goose history table or pending migration marks `db` unavailable.<br>`200`: `{"status":"ok","checks":{"db":"ok","ai":"ok"}}`<br>`503`: `{"status":"unavailable","checks":{"db":"ok\|unavailable","ai":"ok\|unavailable"}}` |

---

## 3. Authentication & Profile (`UC-AUTH-001`, `UC-USR-001`)

| Method & Path | Auth | Behavior |
| --- | --- | --- |
| `GET /api/v1/auth/login` | Public | Redirects to the configured Authentication Provider (initial MVP: Google OAuth 2.0 `@ku.th` via pluggable `AuthProvider` boundary). |
| `GET /api/v1/auth/callback` | Public | Validates provider callback, provisions/loads user + roles + department, sets session cookie. |
| `POST /api/v1/auth/logout` | Auth | Invalidates current session cookie. |
| `GET /api/v1/me` | Auth | Returns current authenticated user profile (`id`, `username`, `roles`, `departmentId`, `isActive`; never exposed publicly). |
| `PATCH /api/v1/me/username` | Auth | Updates unique `username` (`BR-AUTH-006`..`008`). Returns `409 USERNAME_TAKEN` on collision. |

Login accepts an optional same-origin absolute path via `next`. It returns `302` on success and `503 SERVICE_UNAVAILABLE` when Google OAuth is disabled. The callback redirects to that path or defaults to `/admin` for exclusive administrators and `/feed` for other users. On failure it redirects to `/login?error=<code>` with a stable code such as `INVALID_OAUTH_STATE`, `OAUTH_DENIED`, `INVALID_OAUTH_IDENTITY`, `ACCOUNT_INACTIVE`, or `SERVICE_UNAVAILABLE`. Logout returns `204`.

The private profile and successful username patch return `id`, `username`, `realName`, `email`, `emailVerified`, `hostedDomain`, `avatarUrl`, `authProvider`, `roles`, `departmentId`, `isActive`, and `createdAt`. The username patch takes `{"username":"name"}`. Invalid usernames return `422 VALIDATION_ERROR`.

Cookie-authenticated identity writes require a same-origin `Origin` or, when it is absent, a same-origin `Referer`. Conflicting Fetch Metadata or missing origin proof returns `403 FORBIDDEN`. Both identity PATCH endpoints require `Content-Type: application/json` (parameters allowed). A missing or unsupported media type returns `415 UNSUPPORTED_MEDIA_TYPE`.

---

## 4. Authenticated Campus Read Endpoints (Active `@ku.th` Session — `BR-AUTH-003`, `BR-PUB-*`)

> **Privacy Guard (`BR-AUTH-010`, `BR-PUB-010`):** Campus read responses MUST NEVER include `realName`, `email`, `providerSubjectId`, `avatarUrl`, `DRAFT`/`PENDING_REVIEW`/`REJECTED`/`CANCELLED` reports, `Ticket Candidate`, or `threadMessages`.

| Method & Path | Query / Behavior |
| --- | --- |
| `GET /api/v1/campus/tickets` | Public Feed (`UC-PUB-001`, `UC-PUB-002`). Defaults: Active Tickets (`CONFIRMED,IN_PROGRESS,WAITING_INFORMATION`), sort `confirmed_at DESC`, `pageSize=25`. Params: `q` (literal case-insensitive substring within Ticket Number, Title, Summary, linked `CONFIRMED` Report descriptions, Location Name, Location Detail Note, Category Name, or one responsible Department name), `status` (comma-separated), `severity`, `categoryId`, `departmentId`, `locationId`, `dateFrom`, `dateTo`, `page`, `pageSize` (`25|50|100`). |
| `GET /api/v1/campus/tickets/map` | Lightweight markers for `UC-MAP-001` (`ticketNumber`, `title`, `status`, `severity`, `lat`, `lng`, `locationName`, `categoryId`, `thumbnailUrl`). Accepts the same query parameters as Feed. Returns `{ items, totalItems, truncated }` with up to 500 matching markers in Feed order (`truncated: true` when unpaginated results exceed 500) unless `page` or `pageSize` is supplied, in which case it applies the Feed page window (`truncated: false`). |
| `GET /api/v1/campus/tickets/:ticketNumber` | Ticket Detail (`UC-PUB-003`): core fields, `departments` (with per-dept completion status), linked `CONFIRMED` reports (`reportNumber`, `aiGeneratedTitle`, `thumbnailUrl`, `reporterUsername`, `submittedAt`), `reportCount`, `affectedCount`, `viewerHasMarkedAffected` (if logged in), `publicActivities`, `resolutionSummary`, and `feedbackAggregate`. |
| `GET /api/v1/campus/reports/:reportNumber` | Public Report Detail (`UC-PUB-004`). Returns `404` unless `status == 'CONFIRMED'`. Fields: `reportNumber`, `ticketNumber`, `reporterUsername` (current), `description`, `images` (EXIF-stripped), `location`, `submittedAt`. |
| `GET /api/v1/campus/users/:username` | Public Reporter Profile (`UC-PUB-005`): `username` + paginated list of their `CONFIRMED` public reports. Excludes exclusive `ADMINISTRATOR` accounts (`404`); keeps deactivated non-admin profiles readable so historical `CONFIRMED` report attribution links stay intact. |
| `GET /api/v1/campus/master-data` | Active Categories, Departments, and Campus Locations for search filters and map pickers. |

All six routes require cookie authentication and return `401 UNAUTHENTICATED` for missing, invalid, expired, or inactive sessions. Exclusive administrators may read these projections and campus evidence.

The master-data response is `{ categories, departments, locations }`. Each array contains active rows ordered by case-insensitive name and ID. Categories expose `id`, `name`, `description`, and `isActive`. Departments expose `id`, `name`, `responsibilityScope`, and `isActive`. Locations expose `id`, `name`, `type`, `lat`, `lng`, and `isActive`. The response omits staff usernames and uses `Cache-Control: no-store`.

---

## 5. Reporter Endpoints (`UC-RPT-001`..`006`)

Report image reads return `401 UNAUTHENTICATED` for missing, invalid, expired, or inactive sessions. Report lifecycle writes require an active session with the `REPORTER` role. Administrators receive `403 ADMIN_NON_OPERATIONAL` on private Report routes. JSON writes require same-origin proof and `Content-Type: application/json`. Media previews follow the visibility rules below.

| Method & Path | Behavior & Rules |
| --- | --- |
| `POST /api/v1/media/report-images` | Same-origin multipart upload with one `file` field. Accepts PNG/JPEG up to 10 MiB. Strips metadata, preserves JPEG orientation, and stages the image for 24 hours. Returns `201` with `imageId`, `fileName`, `mimeType`, sanitized `sizeBytes`, relative `previewUrl`, and `expiresAt`. |
| `GET /api/v1/media/report-images/:imageId` | Returns sanitized PNG/JPEG bytes. An unexpired staged image is visible only to its uploader. A `DRAFT` or `CANCELLED` attachment is visible to its Report owner. A `PENDING_REVIEW` or `REJECTED` attachment is visible to its owner and active Reviewers. A `CONFIRMED` attachment is visible to any active campus user and served with `Cache-Control: private, no-store` to allow immediate access revocation. |
| `GET /api/v1/my-reports` | Lists caller's own reports (`DRAFT`, `PENDING_REVIEW`, `CONFIRMED`, `REJECTED`, `CANCELLED`). |
| `GET /api/v1/reports/:id` | Returns report detail + latest AI analysis run. Accessible by owner (`reporterId`) or an active `REVIEWER` (for `PENDING_REVIEW`, `CONFIRMED`, and `REJECTED`). |
| `POST /api/v1/reports/drafts` | Save new `DRAFT` (`UC-RPT-001`). Partial fields allowed; any `imageIds` are validated for caller ownership and bound to the new Report in the same transaction (clearing `expires_at`). |
| `POST /api/v1/reports/rephrase` | Optional non-blocking AI writing assistant (`REPORTER` role only, rate-limited per user). Resolves pinned coordinates against active Campus Locations / OpenStreetMap reverse geocoding, proxies `title` (`1–200` chars), `description` (`1–4000` chars), and optional location to `apps/ai` (`POST /v1/triage/rephrase`), and returns `{ title, description }`. Returns `429 RATE_LIMITED` when throttled and `503 SERVICE_UNAVAILABLE` on AI outage without blocking submission. |
| `PATCH /api/v1/reports/:id/draft` | Update existing `DRAFT` (owner only); binds newly added staged `imageIds` owned by caller in the same transaction. |
| `POST /api/v1/reports/:id/submit` | Submit `DRAFT` (or `POST /api/v1/reports` to create+submit directly, `UC-RPT-002`). Validates Title (`1–200` chars), Description, Location+Map Point, `1–5` caller-owned staged/attached `imageIds` (binding them inside the same transaction and clearing `expires_at`); assigns `reportNumber`; sets `PENDING_REVIEW`, `version = 1`; triggers `UC-AI-001` without failing submission on AI outage. Ticket-targeted submission accepts a nullable `requestedTargetTicketId` as an advisory hint. Returns `404 NOT_FOUND` for a missing Ticket or `409 TICKET_IS_FINAL` for a resolved Ticket. |
| `PATCH /api/v1/reports/:id` | Edit `PENDING_REVIEW` report (`UC-RPT-003`, owner only). Validates/binds any new caller-owned staged `imageIds` in the same transaction, increments `version`, marks prior AI runs `isOutdated = true`, triggers `UC-AI-002`. Returns `409` if already `CONFIRMED`/`REJECTED`. |
| `POST /api/v1/reports/:id/cancel` | Cancel `PENDING_REVIEW` report (`UC-RPT-004`, owner only) → `CANCELLED` with `cancelledAt`. |
| `POST /api/v1/reports/:id/duplicate-draft` | Owner-only (`UC-RPT-006`). Send `{}`. Copies the title, description, location and sanitized photos of a `REJECTED` or `CANCELLED` Report to an independent `DRAFT`. If the source preset `locationId` is inactive, the new Draft has `locationId: null` and keeps `locationName`, `detailNote`, `lat`, and `lng`. The source Report remains immutable. Returns `201` with Report detail and new photo previews. |

Duplicate Draft errors use the standard envelope: `400 INVALID_REQUEST` for invalid UUID or JSON, `401 UNAUTHENTICATED`, `403 FORBIDDEN` for failed role or origin checks, `403 ADMIN_NON_OPERATIONAL`, `404 NOT_FOUND` for a missing or non-owned source Report, `409 TRANSITION_FORBIDDEN` for an owned source in an ineligible status, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `500 INTERNAL_ERROR` for an unexpected failure (including missing source image bytes), and `503 SERVICE_UNAVAILABLE` for storage unavailability or a request deadline. Each successful call creates a new Draft.

Report reads include nullable `ticketNumber` for the linked Ticket. Report lifecycle writes return the saved Report detail (201 for creation, 200 otherwise).
Draft create, draft update, and draft submit accept optional fields. Direct submission and pending edit require
`title` (`1–200` chars), `description`, `locationName`, `lat`, and `lng`. Write fields also include optional nullable
`locationId` and `locationDetailNote`, and ordered `imageIds`. Only the two submission endpoints accept `requestedTargetTicketId`. Other Report write bodies containing it receive `400 INVALID_REQUEST`. Omitted fields in draft patches and
submit overrides preserve saved values. A supplied image array replaces attachments. Omitted image IDs
retain attachments on pending edit and draft submit. Direct submit requires an image array. Submit without
overrides and cancel accept `{}`. Submitting or editing a `PENDING_REVIEW` report creates a `PENDING` `ai_analysis_runs` record inside the transaction (marking prior runs `isOutdated = true` on edit), dispatches non-blocking async analysis against `apps/ai` (`POST /v1/triage/analyze`) after commit, and exposes the latest run in `latestAiRun` on `GET /api/v1/reports/:id`, submit, and pending-edit responses without exposing raw embedding vectors (`latestAiRun` is `null` on drafts, cancel, and `GET /api/v1/my-reports` list items).

`locationDetailNote` remains an optional, nullable field on Report writes and AI rephrase requests for backwards compatibility. The web form collects landmarks, rooms, and floors in `description` ([ADR 0018](../docs/decisions/0018-retire-report-location-detail-note-ui.md)). The web client sends `null` for new Reports, including Ticket-targeted Reports, and preserves any saved note when editing, submitting, or rephrasing a legacy draft or editing or rephrasing a pending Report. Read responses still expose saved notes as `location.detailNote` for display, and existing location-text search continues to include them.

My Reports accepts `page` (default 1), `pageSize` (25, 50, 100; default 25), exact `status`,
exact `reportNumber`, and literal case-insensitive substring `q` across number, title, description,
and location text. It returns `items` ordered by descending update time and ID, `pagination`, and
unfiltered caller-only `counts` (`total`, `draft`, `pendingReview`, `confirmed`, `rejected`, `cancelled`).

Media upload returns `400 INVALID_REQUEST` for malformed multipart, `400 INVALID_MEDIA_FORMAT` for unsupported, corrupt, or oversized-dimension images, and `400 MEDIA_TOO_LARGE` when the raw or sanitized file exceeds 10 MiB. It returns `401 UNAUTHENTICATED` for missing or invalid sessions, `403 FORBIDDEN` for invalid origin proof, `403 ADMIN_NON_OPERATIONAL` for administrators, and `415 UNSUPPORTED_MEDIA_TYPE` when the request is not multipart. The HTTP transport rejects bodies over 12 MiB with `413 PAYLOAD_TOO_LARGE`.

Media preview returns `400 INVALID_REQUEST` for a malformed UUID and `404 NOT_FOUND` for a missing, expired, or inaccessible image, including private requests without an authenticated session. A staged row is eligible only while `expires_at > now`. Authorized responses include `X-Content-Type-Options: nosniff`, an inline `Content-Disposition`, and `Cache-Control: private, no-store`. Both operations can return `500 INTERNAL_ERROR` for unexpected failures or `503 SERVICE_UNAVAILABLE` when a dependency is unavailable.

---

## 6. Reviewer Endpoints (`UC-REV-001`..`007`)

All require an active `REVIEWER` session and reject administrators. Mutations require same-origin JSON and enforce **Separation of Duties** (`403 SEPARATION_OF_DUTIES_VIOLATION` if caller is Reporter of the target Report/Ticket).

| Method & Path | Request Body / Rules |
| --- | --- |
| `GET /api/v1/reviewer/queue` | Pending Reports ordered by descending submission time and ID. Filters: literal case-insensitive `q`, exact `reportNumber`, and `aiStatus=NOT_RUN\|PENDING\|COMPLETED\|FAILED`. Lists exclude the caller's Reports. Exact `reportNumber` lookup of the caller's pending Report returns `403 SEPARATION_OF_DUTIES_VIOLATION` without Report or AI details. An exact number with no matching pending Report returns `200` with empty `items`. `pendingCount` and `reviewableCount` count eligible pending Reports, and `activeTicketCount` counts eligible Active Tickets. These counts are independent of request filters and pagination. |
| `GET /api/v1/reviewer/tickets` | Tickets ordered by descending confirmation time and ID. Defaults to Active Tickets. All lists, including ID hydration, exclude Tickets where the caller is a Confirmed Reporter. Filters: optional comma-separated `ids` (up to 10 Ticket UUIDs for hydrating AI similar candidates; malformed UUID or `> 10` returns `400 INVALID_REQUEST`), exact `status`, exact `severity`, and literal case-insensitive `q`, including confirmed Reporter usernames. |
| `GET /api/v1/reviewer/tickets/:ticketNumber` | Ticket workspace detail with department completion, confirmed Reports, and public activities. Returns `403 SEPARATION_OF_DUTIES_VIOLATION` when the caller is a Confirmed Reporter and `404 NOT_FOUND` when the Ticket is missing. |
| `POST /api/v1/reviewer/reports/:id/confirm-existing` | `UC-REV-002`. Body: `{ "expectedVersion": 2, "targetTicketId": "...", "reportTitle": "...", "categoryId": "...", "severityFactors": { "safetyRisk": 2, "operationalImpact": 2, "affectedScope": 1, "urgency": 1 }, "departmentIds": ["..."] }`. Enforces two-level Separation of Duties (caller is neither Reporter of the pending Report nor a Confirmed Reporter of `targetTicketId`, `403 SEPARATION_OF_DUTIES_VIOLATION`), `expectedVersion == report.version` (`409 STALE_REPORT_VERSION`), Active target Ticket (`409 TICKET_IS_FINAL`), and active `categoryId` / `departmentIds` (`≥ 1`). **Does not overwrite** the target Ticket's existing `categoryId`, `severity`, `departments`, `title`, or `summary`; records verified values + AI `overrides` flags in `audit_logs` (`BR-AUD-005`), triggers `UC-AI-003` (isolated failure), and sends Email. |
| `POST /api/v1/reviewer/reports/:id/confirm-new` | `UC-REV-003`. Body: `{ "expectedVersion": 2, "title": "...", "summary": "...", "categoryId": "...", "severityFactors": { "safetyRisk": 2, "operationalImpact": 2, "affectedScope": 1, "urgency": 1 }, "departmentIds": ["..."], "reportTitle": "..." }`. Requires `≥ 1` active department and caller ≠ Reporter of the Report. Creates `CONFIRMED` Ticket + `CONFIRMED` Report + Activity + Audit (`overrides`) + Email. |
| `POST /api/v1/reviewer/reports/:id/reject` | `UC-REV-004`. Body: `{ "expectedVersion": 2, "reason": "..." }`. Mandatory trimmed `reason` of 1–1000 Unicode characters (empty gives `422 REJECTION_REASON_REQUIRED`, over limit gives `422 VALIDATION_ERROR`); caller ≠ Reporter of the Report. |
| `PATCH /api/v1/reviewer/tickets/:ticketId` | `UC-REV-008` (`ADR 0021`). Replaces Title, Summary, Category, and severity factors on an Active Ticket after locking it and checking Ticket-level Separation of Duties. Requires a same-origin, active non-Admin Reviewer session and a JSON object containing all four fields. Title and Summary are trimmed and limited to 1–200 and 1–5000 Unicode characters respectively. `categoryId` is an active category UUID and `severityFactors` supplies all four severity inputs. Returns `200` with `{ ticketId, ticketNumber, title, summary, categoryId, categoryName, severity, severityAssessment, reevaluationRevision, updatedAt }`. Invalid field values return `422 VALIDATION_ERROR`. A valid `categoryId` UUID that references a missing or inactive category returns `422 CATEGORY_UNAVAILABLE`. An identical edit preserves the revision and timestamp. A changed edit increments the revision, outdates unreviewed AI runs, records public and audit events, and refreshes the Ticket embedding asynchronously after commit. |
| `PUT /api/v1/reviewer/tickets/:ticketId/departments` | `UC-REV-006`. Body: `{ "departmentIds": ["..."] }`. Acquires `SELECT ... FOR UPDATE` on Ticket; Active Ticket only; caller is not a Confirmed Reporter of the Ticket; at least one department; new departments must be active; preserves retained assignments and completion metadata; triggers Auto-`RESOLVED` immediately from any Active state if all remaining departments are complete (`BR-DEP-007`), with a resolution summary built from their completion notes or a default. |
| `POST /api/v1/reviewer/tickets/:ticketId/reevaluate` | Manually triggers a fresh `TicketAIReevaluation` (`UC-AI-003`) for an Active Ticket (e.g., retrying a `FAILED` run or refreshing on demand). Acquires `SELECT ... FOR UPDATE` on Ticket, verifies Active Ticket (`409 TICKET_IS_FINAL`) and Ticket-level Separation of Duties (`403 SEPARATION_OF_DUTIES_VIOLATION`), increments `reevaluationRevision`, marks prior unreviewed runs `isOutdated = true`, creates a new `PENDING` run, and dispatches async synthesis. |
| `POST /api/v1/reviewer/tickets/:ticketId/reevaluations/:reevalId/apply` | Reviewer applies (with optional Title/Summary/severityFactors/Department overrides) or dismisses (`action: "apply" \| "dismiss"`) a pending `TicketAIReevaluation` (`BR-AI-015`). Acquires `SELECT ... FOR UPDATE` on Ticket; verifies Active Ticket (`409 TICKET_IS_FINAL`), Ticket-level Separation of Duties (`403 SEPARATION_OF_DUTIES_VIOLATION`), `isReviewed == false`, **`isOutdated == false && ticketRevision == ticket.reevaluationRevision`** (`409 STALE_REEVALUATION`), and `status == 'COMPLETED'` for `"apply"` (`409 TRANSITION_FORBIDDEN` otherwise). If applying updates `departmentIds`, enforces the exact `UC-REV-006` rules (active departments ≥1, preserves completion on retained departments, evaluates `BR-DEP-007` Auto-`RESOLVED`). |
| `POST /api/v1/reviewer/tickets/merge/preview` | `UC-REV-007` advisory synthesis (`ADR 0017`). Body: `{ "sourceTicketId": "...", "targetTicketId": "..." }`. Verifies both Tickets exist, `sourceTicketId != targetTicketId` (`422 VALIDATION_ERROR`), both Tickets are Active (`409 TICKET_IS_FINAL`), and the caller is not a Confirmed Reporter of either Ticket (`403 SEPARATION_OF_DUTIES_VIOLATION`). Calls `apps/ai` (`POST /v1/triage/merge-tickets`) synchronously without mutating state and returns `{ suggestedTitle, suggestedSummary, suggestedCategoryId, suggestedSeverity, severityDetails, recommendedDepartmentIds, keywords, rationale, modelVersion }`. Returns `503 SERVICE_UNAVAILABLE` on AI outage without blocking manual merge execution. |
| `POST /api/v1/reviewer/tickets/merge` | `UC-REV-007` atomic two-ticket merge (`ADR 0017`). Body: `{ "sourceTicketId": "...", "targetTicketId": "...", "title": "...", "summary": "...", "categoryId": "...", "severityFactors": { "safetyRisk": 2, "operationalImpact": 2, "affectedScope": 1, "urgency": 1 }, "departmentIds": ["..."] }`. Locks both Ticket rows `FOR UPDATE` in canonical sorted UUID order; verifies `sourceTicketId != targetTicketId`, both Tickets Active (`409 TICKET_IS_FINAL`), two-ticket Separation of Duties (`403 SEPARATION_OF_DUTIES_VIOLATION`), and active `categoryId` / `departmentIds` (`≥ 1`). Moves `CONFIRMED` Reports, unreviewed (`DRAFT`/`PENDING_REVIEW`) `requested_target_ticket_id` hints, and `email_notification_logs` (marking unsent rows `FAILED` so stale links are not delivered) from Source to Target, merges `ticket_affected_users` idempotently, updates Target (`title`, `summary`, `categoryId`, `severity`, `reevaluationRevision++`) and Target's departments (`UC-REV-006` / `BR-DEP-007` Auto-`RESOLVED`), appends `REPORT_ATTACHED` activity on Target, permanently deletes the Source Ticket row (cascading Source `ticket_embeddings`, assignments, activities, `activity_evidence_images`, thread messages, feedback, and reevaluations), writes `MERGE_TICKETS` audit entries for both Tickets, and sweeps cascaded Source activity-evidence objects + refreshes Target `ticket_embeddings` post-commit. Returns `{ sourceTicketId, sourceTicketNumber, targetTicketId, targetTicketNumber, targetStatus, movedReportCount, movedAffectedCount }`. |

| `GET /api/v1/reviewer/tickets/:ticketId/reports/:reportId/move-candidates` | Advisory destination shortlist for an active non-Admin Reviewer. Both IDs must be UUIDs (`400 INVALID_REQUEST`). Checks Source existence, Ticket-level Separation of Duties, Active status, Confirmed Report membership, and Report ownership in that order (`404 NOT_FOUND`, `403 SEPARATION_OF_DUTIES_VIOLATION`, `409 TICKET_IS_FINAL`). Returns `200 { aiStatus, candidates: [{ similarity, ticket }] }`, where `ticket` is a Reviewer Ticket summary. Excludes Source and the caller's Confirmed Tickets before ranking the existing Active matching pool. Returns up to five scores of at least 40.0, ordered by score descending and Ticket UUID ascending. Without a matcher or a fresh, completed analysis for the current Report version with a valid stored embedding, returns `{ "aiStatus": "UNAVAILABLE", "candidates": [] }`. `COMPLETED` with an empty list means no eligible match met the threshold. No live AI request or write is performed. Uses the standard no-store and request ID headers and authentication and service error envelopes. |
| `POST /api/v1/reviewer/tickets/:ticketId/reports/:reportId/move` | Body `{ targetTicketId }`. Both Tickets must be distinct and Active. Checks Report ownership and Confirmed membership on both Tickets. Returns `200 { reportId, reportNumber, sourceTicketId, sourceTicketNumber, targetTicketId, targetTicketNumber }`, `404 NOT_FOUND` for an unlinked Report, or `409 LAST_REPORT_USE_MERGE` when Source has only one Report. |
| `POST /api/v1/reviewer/tickets/:ticketId/reports/:reportId/detach-reject` | UC-REV-011. Same-origin Reviewer JSON `{ reason, confirmVoidTicket }`, with confirmation defaulting to false. Reason uses the UC-REV-004 rules. Returns `200` with `{ ticketId, ticketNumber, reportId, reportNumber, reportStatus: "REJECTED", ticketVoided }`. Ticket Separation of Duties is checked before final status. A final Ticket returns `409 TICKET_IS_FINAL`. Missing membership returns `404 NOT_FOUND`. Report Separation of Duties is checked before reason validation. When the Ticket survives, detach and reject invalidates unsent confirmation and reassignment emails for the Report in the same transaction. Voiding the Ticket ends all unsent delivery for that Ticket. The last Confirmed Report requires `confirmVoidTicket: true` or returns `409 CONFIRM_VOID_REQUIRED`. The public detachment activity contains no reason, Report number, or PII. |
| `POST /api/v1/reviewer/tickets/:ticketId/split/preview` | Body `{ reportIds }`. Deduplicates the selection and verifies that 1..N−1 Confirmed Reports belong to Active Source. Returns advisory `200 { suggestedTitle, suggestedSummary, suggestedCategoryId, suggestedSeverity, severityDetails, recommendedDepartmentIds, keywords, rationale, modelVersion, severityConfidence }`. Unavailable AI or valid selections above 50 return `503 SERVICE_UNAVAILABLE` with manual fallback. |
| `POST /api/v1/reviewer/tickets/:ticketId/split` | Body `{ reportIds, primaryLocationReportId, title, summary, categoryId, severityFactors, departmentIds }`. Source must be Active. Select 1..N−1 distinct Confirmed Reports and choose one of them for location. The trimmed title and summary limits are 200 and 5000 characters. Category and distinct Departments must be active. Returns `201 { sourceTicketId, sourceTicketNumber, newTicketId, newTicketNumber, movedReportCount }`. |

Move and Split require an active non-Admin Reviewer session and same-origin JSON. Resolved Tickets return `409 TICKET_IS_FINAL` and self-reported Tickets return `403 SEPARATION_OF_DUTIES_VIOLATION`. Move and Split Preview return the Separation of Duties error before checking for final status. Move and Split invalidate superseded unsent reassignment emails in the same transaction as the new membership. Selecting all Reports for Preview or Split returns `409 LAST_REPORT_REMAINING_REQUIRED`; empty or foreign selections return `422 VALIDATION_ERROR`. Malformed JSON or UUIDs return `400 INVALID_REQUEST`. Writes commit activity, audit, and notification snapshots with the reassignment; AI and email delivery run asynchronously.

For `UC-REV-008`, malformed paths and JSON return `400 INVALID_REQUEST`. Session failures return `401 UNAUTHENTICATED`. Origin, role, and Separation of Duties failures return `403 FORBIDDEN`, `403 ADMIN_NON_OPERATIONAL`, or `403 SEPARATION_OF_DUTIES_VIOLATION`. Missing Tickets return `404 NOT_FOUND` and resolved Tickets return `409 TICKET_IS_FINAL`. Body limits and unsupported media or encoding return `413 PAYLOAD_TOO_LARGE` and `415 UNSUPPORTED_MEDIA_TYPE`. Invalid metadata returns `422 VALIDATION_ERROR`. A missing or inactive category referenced by `categoryId` returns `422 CATEGORY_UNAVAILABLE`. Unexpected failures and request deadlines return `500 INTERNAL_ERROR` and `503 SERVICE_UNAVAILABLE`.

Reviewer severity decisions accept `severityFactors` containing `safetyRisk`, `operationalImpact`, `affectedScope`, and `urgency` as integers from 0 through 3. Raw `severity` yields `400 INVALID_REQUEST`. Missing required factors, incomplete factors, null factors, and out-of-range values yield `422 VALIDATION_ERROR`. For re-evaluation apply, omitting `severityFactors` uses the completed run’s stored AI factors. If those factors are missing, apply returns `422 VALIDATION_ERROR` unless the Reviewer supplies valid factors. The server computes the result with Campus Default. Confirm-existing preserves the target Ticket’s saved assessment.

Reviewer Ticket summary, detail and metadata edit responses, and Department Ticket workspace detail include `severityAssessment: { riskScore, factors, safetyOverrideTriggered, policy: { weights, thresholds, safetyOverride } }`. Public Ticket responses expose only the computed severity level. Merge and split previews and completed Ticket re-evaluations include advisory `severityDetails: { riskScore, factors, safetyOverrideTriggered }`. Pending and failed Ticket re-evaluations return null details.

Reviewer lists use `items` and `pagination` with page sizes 25, 50, and 100. `GET /api/v1/reviewer/queue` hydrates each item's `latestAiRun` from `ai_analysis_runs` (nullable when no run exists) and filters `aiStatus` (`NOT_RUN`, `PENDING`, `COMPLETED`, `FAILED`) strictly against the active non-outdated run for each Report's current `version`. When `reportNumber` is supplied (single-report inspection) and the active `COMPLETED` run has a stored report embedding vector, `latestAiRun` (`matchDecision`, `candidateTicketId`, `candidateSimilarity`, `similarCandidates`) is dynamically recalculated against current Active Tickets (`ticket_embeddings`). Reviewer ticket endpoints hydrate `pendingReevaluation` from `ticket_ai_reevaluations` for the Ticket's latest unreviewed non-outdated revision (`null` on `RESOLVED` Tickets or when none is pending). Confirmation audits record `severity`, `severityFactors`, `riskScore`, and `safetyOverrideTriggered`. For an active version-matched `COMPLETED` AI run, the audit includes `aiRunId`, `overrides` (including the computed level difference at `severity`), and, when the run has factor details, `aiSeverityFactors`, `overrides.severityFactors`, and the per-factor `severityFactorOverrides` map (`BR-AUD-005`). Reporter identity in workspace projections is limited to the current username and the caller-relative `isSelfReported` flag.

Confirmation returns `{ reportId, ticketId, ticketNumber }` (201 for new, 200 for existing). Reject returns `{ reportId, status, version }`. Ticket projections include required `categoryName` for active and soft-disabled categories. Assignments are ordered by case-insensitive department name and department ID. Public activities include nullable `departmentName` and `evidenceImages`. Auto-resolution follows the associated events when timestamps tie. Identical department replacements preserve audit history unless the replacement triggers auto-resolution. Confirmed Report content and its display title are read-only. Department replacement returns `{ ticketId, status, resolvedAt }`. Confirmation and rejection queue Major Event Email for the Report owner in the write transaction. Department replacement queues a resolution email with completion notes and evidence from retained completed departments for distinct active Confirmed Reporters when it auto-resolves the Ticket. Delivery is asynchronous.

---

## 7. Department & Ticket Operation Endpoints (`UC-DEP-*`, `UC-TKT-*`)

All require `DEPARTMENT_STAFF` (for assigned Department) or `REVIEWER` where noted, and enforce **Separation of Duties** (`BR-ROLE-004`, `BR-ROLE-005`).

| Method & Path | Role | Behavior & Rules |
| --- | --- | --- |
| `GET /api/v1/department/tickets` | Dept Staff | `UC-DEP-001`. Active and filterable Final Tickets assigned to the caller's Department. The list and all four summary counts (`activeCount`, `pendingCount`, `waitingOthersCount`, and `resolvedCount`) exclude Tickets where the caller is a Confirmed Reporter. Summary counts are independent of request filters and pagination. Department analytics cover the entire Department. |
| `GET /api/v1/department/tickets/:ticketNumber` | Assigned Dept Staff | Ticket workspace with assignment progress, self-report eligibility, counts, and public activity with evidence. Returns `403 SEPARATION_OF_DUTIES_VIOLATION` for a Confirmed Reporter in the assigned Department, `403 FORBIDDEN` for unassigned staff, and `404 NOT_FOUND` when the Ticket is missing. |
| `POST /api/v1/tickets/:ticketId/start` | Assigned Dept Staff | `UC-TKT-001`. `CONFIRMED → IN_PROGRESS`. |
| `POST /api/v1/tickets/:ticketId/resume` | Assigned Dept Staff | `UC-TKT-003`. `WAITING_INFORMATION → IN_PROGRESS`. |
| `POST /api/v1/tickets/:ticketId/actions` | Assigned Dept Staff | `UC-DEP-002`. Records operational update + optional EXIF-stripped evidence images onto Public Activity Timeline while Ticket is `IN_PROGRESS` (including follow-up notes from an already-completed department on multi-department tickets until the Ticket auto-resolves). Queues a `DEPARTMENT_ACTION` email with the progress description and bound evidence for each distinct active Confirmed Reporter. |
| `POST /api/v1/tickets/:ticketId/departments/complete` | Assigned Dept Staff | `UC-DEP-003`. Acquires `SELECT ... FOR UPDATE` on Ticket; Ticket must be `IN_PROGRESS`. Marks caller's Department `isCompleted = true` with optional `note`. Re-checks all assignments under the lock; if all assigned departments are complete, transitions Ticket to `RESOLVED` immediately (`UC-TKT-004`), appends a single `AUTO_RESOLVED` activity, queues one `RESOLVED` email with completion notes and evidence per distinct active Confirmed Reporter, and commits. Delivery is asynchronous. |
| `POST /api/v1/tickets/:ticketId/departments/undo-complete` | Assigned Dept Staff | `UC-DEP-005`. Same-origin cookie-authenticated JSON `{ reason }`. Locks the Ticket and clears the caller’s Department completion on `IN_PROGRESS` or `WAITING_INFORMATION`. Returns the updated workspace (200, `Cache-Control: no-store`). Logs a public undo activity and audit entry without changing Ticket status or sending email. Returns `409 TICKET_IS_FINAL` on `RESOLVED` and `409 NOT_COMPLETED` when the assignment is incomplete. The trimmed reason must contain 1–2,000 Unicode code points and no NUL, or the API returns `422 VALIDATION_ERROR`. |
| `GET /api/v1/department/analytics` | Dept Staff | `UC-DEP-004`. Scoped strictly to caller's single Department. Optional `period`: `all`, `7d`, or `30d`. |

Department list uses standard pagination and supports `group=active|resolved` (default active) or comma-separated `status`, plus `severity`, `categoryId`, `locationId`, and `q`. Search matches individual Ticket fields and category name. Use `myCompletion=pending|completed` to restrict the Active list by the caller’s assignment. Unknown values or a non-empty filter combined with `group=resolved` or a status list containing `RESOLVED` return `400 INVALID_REQUEST`. The caller-eligible summary is independent of list filters, and `pendingCount + waitingOthersCount == activeCount`. Start and resume return the updated workspace. Actions accept `{ summary, evidenceImageIds? }` and return `{ activity, ticket }` (201). Completion accepts `{ note?, evidenceImageIds? }` and returns the updated workspace with `autoResolved`. Summary is required, and both text fields have a 2000-character limit. Evidence IDs are distinct and ordered, with at most five per command. Missing, foreign, expired, or already bound evidence IDs return `422 VALIDATION_ERROR`. Progress, completion, and completion undo activities have null status fields. Resolution emails use evidence from current, unreverted completions. The audit entry includes `activityId`, `evidenceImageIds`, and `autoResolved`.

| Method & Path | Role | Behavior |
| --- | --- | --- |
| `POST /api/v1/media/activity-images` | Dept Staff | Upload one multipart `file` (201). Same file limits and upload response shape as report images. Images are EXIF-stripped and staged for 24 hours. |
| `GET /api/v1/media/activity-images/:imageId` | Active session | Missing, invalid, expired, or inactive sessions return `401 UNAUTHENTICATED`. Staged images require the uploader's session. Missing, expired, and inaccessible images return 404 to authenticated callers. Bound images are campus-visible and use the same binary response headers as report media. |

---

## 8. Private Thread, Affected & Feedback Endpoints

> **Thread Participant Eligibility (`BR-THR-001`..`005`):** Active non-Admin users who own a Confirmed Report on the Ticket or belong to an assigned Responsible Department as `DEPARTMENT_STAFF`. Confirmed ownership takes precedence for participation and records `authorRole` as `REPORTER`. Other eligible participants use `DEPARTMENT_STAFF`. A Reviewer role alone grants no access. Ineligible authenticated callers receive `403 THREAD_ACCESS_DENIED` on thread routes and `404 NOT_FOUND` on image reads.
> Messages include `messageType` and `images`. The Resume operation writes a private `SESSION_CLOSED` marker in the same transaction.
> **Thread Status Lifecycle:** Posting is allowed **only** in `WAITING_INFORMATION` (`409 THREAD_READ_ONLY` in all other states). `IN_PROGRESS` allows read-only access to history **only when messages already exist**. `CONFIRMED` and `RESOLVED` keep the Thread hidden/closed (`canView: false`, `canPost: false`).

| Method & Path | Auth / Role | Behavior & Rules |
| --- | --- | --- |
| `GET /api/v1/tickets/:ticketId/thread` | Authorized Thread Participant | Returns `{ "ticketStatus": "...", "canView": true, "canPost": true, "messages": [...] }` according to the status lifecycle above (`canView: true` in `WAITING_INFORMATION`, or in `IN_PROGRESS` when `messages.length > 0`; `canPost: true` only in `WAITING_INFORMATION`). Returns `403 THREAD_ACCESS_DENIED` to unauthorized callers. |
| `GET /api/v1/tickets/:ticketId/thread/events` | Authorized Thread Participant | Streams private updates only in `WAITING_INFORMATION`. See the event contract below. |
| `POST /api/v1/tickets/:ticketId/thread/request-info` | Active non-Admin assigned Department Staff | Accepts no body or `{}`. Returns `201` with `{ ticketStatus, message }` containing a `SESSION_OPENED` marker. Only `CONFIRMED` and `IN_PROGRESS` can enter `WAITING_INFORMATION`. Notifies distinct active Confirmed Reporters. Assigned staff with a Confirmed Report on the Ticket receive `403 SEPARATION_OF_DUTIES_VIOLATION`. |
| `POST /api/v1/tickets/:ticketId/thread/messages` | Authorized Thread Participant | Accepts `{ body?, imageIds? }` and returns the created `USER_MESSAGE` with ordered images. Requires text or one to five eligible staged images. Invalid content or IDs return `422 VALIDATION_ERROR`. Posts only in `WAITING_INFORMATION`. Attachment posts return `503 SERVICE_UNAVAILABLE` if the image service is unavailable. |
| `POST /api/v1/tickets/:ticketId/thread/images` | Authorized Thread Participant | Stages one multipart `file` in `WAITING_INFORMATION`, returning `201` with the image metadata and 24-hour expiry. PNG/JPEG, at most 5 MiB, with a filename suffix matching the detected MIME type (`.png`, `.jpg`, or `.jpeg`). Invalid format or size returns `400 INVALID_MEDIA_FORMAT` or `400 MEDIA_TOO_LARGE`. |
| `GET /api/v1/media/thread-images/:imageId` | Authorized Thread Participant | Private, no-store binary response with nosniff. Bound images follow thread history access. Staged images require the uploader, unexpired staging and `WAITING_INFORMATION`. Inaccessible images return `404`. |
| `PUT /api/v1/tickets/:ticketId/affected` | Auth non-Admin | `UC-AFF-001`. Marks caller affected on an **Active Ticket** (idempotent). Returns `409 TICKET_IS_FINAL` on Final Tickets. |
| `DELETE /api/v1/tickets/:ticketId/affected` | Auth non-Admin | `UC-AFF-001`. Idempotently unmarks caller affected while Ticket is Active. Both methods return `{ ticketId, marked, affectedCount }`. |
| `POST /api/v1/tickets/:ticketId/feedback` | Confirmed Reporter of Ticket | `UC-FBK-001`. Creates the caller’s immutable feedback once (binary verdicts and dissatisfaction reasons) on a **`RESOLVED` Ticket only**. Recalculates aggregates. |

### Private Thread Events

The cookie-authenticated GET accepts an optional UUID cursor. A non-empty `Last-Event-ID` header takes precedence over `afterId`. A missing cursor replays the authorized history. Catch-up delivers rows strictly after the cursor in `(created_at, id)` order. An unknown or foreign cursor produces `resync` with `{ ticketId }` and closes the stream. The client then reloads the thread.

A successful response uses `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, and `X-Request-Id`. The server writes keepalive comments every 25 seconds and closes the connection after ten minutes.

| Event | Data |
| --- | --- |
| `message.created` | An existing private Thread message DTO with hydrated images. The SSE `id` is the message UUID. |
| `thread.state_changed` | `{ ticketId, ticketStatus, canView, canPost: false, message? }`. `IN_PROGRESS` includes the `SESSION_CLOSED` marker when present. `RESOLVED` or `VOIDED` sends `canView: false` and no history. `VOIDED` denotes a deleted merge source or voided Ticket on an existing stream. The stream closes after the event. |
| `access.revoked` | `{ ticketId, reason: "ACCESS_REVOKED" }`. The stream closes after the event. |

Admission failures use the JSON error envelope and `Cache-Control: no-store`. Responses include `400 INVALID_REQUEST`, `401 UNAUTHENTICATED`, `403 THREAD_ACCESS_DENIED`, `404 NOT_FOUND`, `409 THREAD_READ_ONLY`, `429 RATE_LIMITED` at five concurrent streams per user, `500 INTERNAL_ERROR`, and `503 SERVICE_UNAVAILABLE`.

---

## 9. Administrator Endpoints (`UC-ADM-001`..`006`)

Each endpoint requires the designated exclusive administrator role. Both roles can list and update users within the rules below and read their scoped analytics and audit. Categories, the campus registry, and AI settings require Global Admin. Department and location administration requires Campus Admin.

| Method & Path | Behavior |
| --- | --- |
| `GET /api/v1/admin/users`, `PATCH /api/v1/admin/users/:id` | List users and update access according to the role-specific contract below. |
| `GET /api/v1/admin/categories`, `POST /api/v1/admin/categories`, `PATCH /api/v1/admin/categories/:id` | Create, update, and soft-disable (`isActive: false`) Problem Categories. |
| `GET /api/v1/admin/departments`, `POST /api/v1/admin/departments`, `PATCH /api/v1/admin/departments/:id` | Create, update, soft-disable Departments and manage responsibility scopes. |
| `GET /api/v1/admin/locations`, `POST /api/v1/admin/locations`, `PATCH /api/v1/admin/locations/:id` | Create, update, soft-disable campus-scoped locations. |
| `GET /api/v1/admin/analytics` | `UC-ADM-005`. System-wide KPIs (distinct Tickets, Reports, Affected Users), breakdowns, time metrics (`Review`, `Resolution`, `Total Lead`, `Aging`), satisfaction, and Department Performance table. |
| `GET /api/v1/admin/audit-logs` | Paginated read-only audit log explorer for compliance verification (`BR-AUD-008`..`009`). |
| `GET /api/v1/admin/ai-policies`, `POST /api/v1/admin/ai-policies`, `POST /api/v1/admin/ai-policies/:id/activate` | View active AI severity policy & version history, apply a new active policy version, or roll back to a previous version (ADR 0028). |
| `POST /api/v1/admin/ai-policies/simulate` | Dry-run historical impact simulation (confusion matrix & changed predictions) of severity weights/thresholds over confirmed Tickets (ADR 0028). |
| `GET /api/v1/admin/ai-settings/model`, `PATCH /api/v1/admin/ai-settings/model` | `UC-ADM-006`. View and update the active allowlisted Triage LLM model (`422 INVALID_AI_MODEL` on unsupported model, audited via `UPDATE_AI_MODEL_SETTING`), while embeddings remain locked (`ADR 0029`). |

### Phase 1 admin responses

* Users list uses the pagination envelope and supports `q` (username, real name or email), `role`, and `isActive`. Rows and successful updates use the private profile shape. PATCH fields depend on the caller’s administrator role. See [User administration](#user-administration-adr-0035).
* Audit rows include `id`, `entityType`, `entityId`, `action`, `actorType`, `actorUserId`, `actorRoles`, `departmentId`, `details`, and `createdAt`. Filters are `entityType`, `action`, and `actorUserId`. Lists default to page 1 and page size 25, with 25, 50, and 100 supported.

### Phase 2 master data

* Lists use the pagination envelope and accept `page`, `pageSize`, `q`, and `isActive=true|false`. Search matches literal substrings case-insensitively in names, category descriptions, and department scopes. Location lists also accept an exact `type`. Both active and disabled records appear by default, ordered by lowercase name and ID.
* Department list rows add `staffUsernames`, a sorted array of active assigned department staff usernames. Department write responses use the same fields as public department rows.
* POST returns `201` with an active record. Send `name` for each resource, optional `description` or `responsibilityScope` for categories or departments, and required `type`, `lat`, and `lng` for locations. PATCH returns `200`; send any nonempty subset of the corresponding create fields plus `isActive`. Disabling preserves the row and its name reservation.
* Writes require JSON and same-origin proof under the cookie authentication rules above. Nulls, unknown fields, malformed JSON, empty patches, and invalid IDs or list filters return `400 INVALID_REQUEST`. An unsupported content type returns `415 UNSUPPORTED_MEDIA_TYPE`. Missing patch targets return `404 NOT_FOUND`. A case-insensitive name collision returns `409 NAME_TAKEN`. Invalid fields return `422 VALIDATION_ERROR`; coordinates outside the inclusive campus bounds return `422 COORDINATES_OUT_OF_BOUNDS`.
* Names are trimmed, exclude control characters, and have limits of 120, 160, and 200 Unicode characters for categories, departments, and locations respectively. Descriptions and scopes are trimmed and limited to 1,000 Unicode characters. Campus bounds are latitude 13.839–13.858 and longitude 100.557–100.580.

## Phase 7 response details

Private thread routes use cookie authentication. Missing or invalid sessions return
`401 UNAUTHENTICATED`. Recognized inactive accounts and non-participants return
`403 THREAD_ACCESS_DENIED`. Request-info also enforces Ticket-level Separation of
Duties. Message posts accept `{ body?, imageIds? }` with trimmed text up to 5000 characters, one to five images, or both. Messages
contain the author ID, role, current username, nullable author department ID and
name, body, Ticket ID and creation time. Request-info returns
`{ ticketStatus, message }` with status 201; a reply returns the message with 201.

Feedback accepts `{ ratings: { speed, quality, communication, overall }, reasons?, comment? }`.
All four verdicts are `SATISFIED` or `DISSATISFIED`. The reasons object has optional
arrays for speed, quality, and communication. Each dissatisfied operational
dimension requires a valid reason from its taxonomy. Satisfied dimensions require
empty arrays. Reasons are deduplicated in taxonomy order. The optional comment
is trimmed to null when blank and limited to 2,000 Unicode characters without
NUL. Invalid feedback values return `422 VALIDATION_ERROR`.

The first submission returns `201 Created` with `{ submission, aggregate }`. A repeat returns `409 FEEDBACK_ALREADY_SUBMITTED`. Submissions include all three
reason arrays. The public aggregate contains `count`, `satisfiedCount`,
`satisfactionRate`, and four dimensions with `satisfiedCount`, `dissatisfiedCount`,
and `satisfactionRate`. Rates are percentages and are null for empty samples.
The headline mirrors overall. Public Ticket Detail returns a null aggregate for
active Tickets. An active non-admin Confirmed Reporter on a resolved Ticket can
submit only while their `viewerFeedback` is null. After submitting they receive
their own immutable `viewerFeedback` with `viewerCanSubmitFeedback: false`.
Viewer-specific responses use `Cache-Control: no-store`.

Department analytics returns department identity, period, summary, time metrics,
breakdowns, trend, satisfaction and assigned Tickets. Department scope follows
current assignments to the caller’s sole Department. Both Admin roles receive
`403 ADMIN_NON_OPERATIONAL`. An invalid `period` returns `400 INVALID_REQUEST`.
As with Admin analytics, the default is `all` and the `7d` and `30d` snapshots
use rolling 24-hour windows based on Ticket confirmation time.

- `summary` keeps Ticket, Confirmed Report and Affected User counts distinct.
  Affected User counts sum distinct Ticket/user pairs. The active workload
  consists of `pendingMyDepartmentCount` (own assignment incomplete) and
  `waitingOtherDepartmentsCount` (own assignment complete).
- `timeMetrics` includes average resolution time from confirmation, average
  lead time from the earliest Confirmed Report submission to resolution,
  average aging since confirmation for active Tickets, and average time from
  confirmation to own assignment completion across completed assignments.
  Times are in milliseconds and averages without samples are null.
  `summary.avgResolutionTimeMs` mirrors `timeMetrics.avgResolutionTimeMs`
  for existing clients.
- `breakdowns` groups Tickets by status, splits each severity into active
  and resolved counts, groups Tickets and their Confirmed Reports by Ticket
  category, and ranks Confirmed Reports by Report location.
  `breakdowns.locations` includes only listed campus locations and the
  `unlisted` bucket that have at least one Confirmed Report in the scoped
  period, sorted by descending `reportCount`, ascending `name`, and ascending
  `id` (returning `[]` when empty).
- `trend` uses event time, so a Ticket confirmed before the period can
  contribute a resolution within it. Buckets use Asia/Bangkok dates,
  with daily counts for bounded periods and monthly counts for `all`.
  Each row contains `bucketStart` (local date), `confirmedCount` and
  `resolvedCount`. Empty buckets display zero counts. The first and last day
  of a rolling window may be partial.
- Ticket rows include category and location names, own department completion,
  the separate Confirmed Report and Affected User counts, and either
  `agingMs` (active) or `resolutionTimeMs` (resolved). The other duration is
  null. Rows and feedback contain no Reporter identities or private messages.

Admin analytics returns period, summary, time metrics, satisfaction, breakdowns,
department performance and global retention counts.
Analytics satisfaction adds `dissatisfactionReasons`, an array of anonymous
`{ dimension, reasonCode, count }` rows sorted by descending count and ascending
dimension and code. It is empty when there are no reasons. Department performance
includes `satisfactionRate` based on overall and `feedbackCount`.
Admin period defaults to `all` and also accepts `7d` or `30d`. Ticket scope uses
confirmation time. Review time also includes rejected Reports decided in the
period. Optional `departmentQ` filters only department performance, by name or
responsibility scope. Invalid periods and NUL in the search return
`400 INVALID_REQUEST`. Durations use milliseconds; averages without samples
are null. Retention counts use the same 30-day cutoff as the purge job.

## Multi-campus API

- `GET /api/v1/campus/master-data?campusId=` returns the campus registry and active categories, departments and locations; departments and locations carry `campusId`. Categories are global. `PATCH /api/v1/me/campus` accepts an active `campusId` and uses the same-origin write guard. Private session and profile data include nullable `campusId`, `adminCampusId`, `departmentCampusId`, `reviewerCampusId`, and `departmentName`. The department name includes existing inactive assignments.
- Global Admin manages campuses with `GET /api/v1/admin/campuses`, `POST /api/v1/admin/campuses`, and `PATCH /api/v1/admin/campuses/:id`. Campus Admin manages only own campus locations and departments. All department and location admin methods return `403 FORBIDDEN` for Global Admin.
- Campus Admin list and create use their assigned campus when `campusId` is omitted and return `403 FORBIDDEN` for another campus. PATCH checks the existing resource campus before applying changes. A department or location PATCH may repeat the stored campus ID. After record lookup and scope checks, an attempt to change it returns `400 INVALID_REQUEST`.
- Report create takes `campusId`; draft and pending updates may change it under the lifecycle rules. Report and Ticket responses include campus identity. Feed, map, personal history, and public profile accept a campus filter. The map uses exactly one campus.
- Reviewer queue and workspace are scoped to the single `reviewerCampusId`. A queue or workspace list filter for another campus returns `403 FORBIDDEN`. Authorized relationships across campuses return `422 CAMPUS_MISMATCH`. Direct reads outside operational scope return `403 FORBIDDEN`. Admin operations on Reports and Tickets return `403 ADMIN_NON_OPERATIONAL`.
- Global Admin analytics and audit accept `campusId`; analytics includes per-campus breakdowns. Campus Admin analytics and audit use the assigned campus.

### User administration (ADR 0035)

- `GET /api/v1/admin/users` supports paging, search, role, and activation filters. Global Admin may filter all users by campus. Both Campus Admin list modes exclude administrator accounts and apply the configured OAuth email domain (`ku.th` by default, any domain with loopback-only `*`). An empty `q` lists users with home-campus, Reviewer campus, or department campus associations, including inactive accounts. A non-empty `q` can discover active accounts across campuses.
- Global Admin PATCH accepts `roles`, `adminCampusId`, and `isActive`. `roles` may contain one administrator role, or `["REPORTER"]` to demote an administrator. Setting `adminCampusId` is valid only for Campus Administrator, which requires exactly one existing campus. Promotion replaces all roles and clears the Reviewer and department assignments. Demotion clears all three scopes and installs Reporter alone. Deactivation revokes sessions. The audit log records before and after access. Self-demotion and self-suspension return `403 SELF_ADMIN_CHANGE_FORBIDDEN`, with `409 LAST_ACTIVE_ADMIN` taking precedence when the change removes the last active Global Admin.
- Campus Admin PATCH accepts `reporter` and `reviewer` boolean toggles and nullable `departmentId`. Reviewer grant uses the actor's campus. Setting a department grants Department Staff, and explicit null clears it. A newly assigned department must be active and in the actor's campus. An account must retain at least one role. If a Reviewer also holds Department Staff, both assignments must use the same campus.
- A Campus Admin can edit active non-Admin accounts within the configured OAuth email domain. Administrator roles, activation, and administrator campus changes are reserved for Global Admin. Forbidden fields or targets return `403 FORBIDDEN`. A target already operating in a different campus returns `409 OPERATIONAL_CAMPUS_CONFLICT` for a Campus Admin edit. Global Admin operational role and assignment changes return `403 FORBIDDEN`. Invalid resulting role or scope combinations return `422 VALIDATION_ERROR`.
