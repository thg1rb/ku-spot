# KU Spot — Use Case Specification (Requirement Freeze 1)

> **Source of Truth:** Derived from **Requirement Freeze 1 (V4)** and linked to [docs/business-rules.md](business-rules.md) (`BR-*`). The active Use Cases below define the expected end-to-end behavior across Web, Go API, and Python AI Gateway (`UC-TKT-005` was retired with the removal of `CANNOT_RESOLVE`).

---

## 1. Actors

* **Authenticated User (@ku.th)** — Campus member accessing the feed, Ticket and Confirmed Report details, map, activity, or reporter profiles.
* **Reporter** — Authenticated campus user who creates/edits/cancels Reports, participates in private Threads for their confirmed Tickets, toggles Mark Affected, and submits Feedback and views their receipt.
* **Reviewer** — Central triage officer who verifies Reports, overrides AI recommendations, controls Ticket matching and Responsible Department assignments, views linked Confirmed Reports, and requests additional information.
* **Department Staff** — Staff belonging to at most one Department who operates on assigned Active Tickets, records actions/evidence, confirms department completion, and views Department Analytics.
* **Global Administrator** — Manages administrator appointments, account activation, campus registry, categories, and AI configuration. Reads university-wide analytics and audit.
* **Campus Administrator** — Manages assigned-campus departments, locations, and operational user access. Reads campus analytics and audit. Both administrator roles are exclusive and non-operational.
* **AI Service** — Stateless multimodal Decision Support service (`apps/ai`) analyzing Images + Description + Location.
* **Authentication Provider** — Initial MVP provider is **Google OAuth 2.0 (`@ku.th`)** (`BR-AUTH-001`), abstracted behind a pluggable provider boundary (`BR-AUTH-004`) to support future providers (e.g., KU-ALL SSO).
* **Email Service** — Outbound notification provider delivering Major Event Emails to Ticket Reporters.
* **System** — Automated backend orchestration (e.g., Auto-`RESOLVED` on multi-department completion, 30-day retention purge).

---

## 2. Use Case Catalog

| ID | Use Case | Primary Actor | Rule Group |
| --- | --- | --- | --- |
| `UC-AUTH-001` | Login with Google OAuth 2.0 (`@ku.th`) via Pluggable Auth Provider | KU account holder | `BR-AUTH-001`..`004`, `BR-ROLE-001`..`003` |
| `UC-USR-001` | Set or Change Username | Authenticated User | `BR-AUTH-005`..`010` |
| `UC-RPT-001` | Save / Resume Draft Report | Reporter | `BR-RLC-001`, `BR-RET-001`, `BR-RET-003` |
| `UC-RPT-002` | Submit Report | Reporter | `BR-RPT-001`..`007`, `BR-AI-001`..`020` |
| `UC-RPT-003` | Edit Pending Report | Reporter | `BR-RPT-008`..`012`, `BR-ROLE-004` |
| `UC-RPT-004` | Cancel Pending Report | Reporter | `BR-RLC-006`, `BR-RLC-009`, `BR-RET-002` |
| `UC-RPT-005` | Add Report from Existing Active Ticket | Reporter | `BR-RPT-014`..`015`, `BR-REV-003`..`005` |
| `UC-RPT-006` | Duplicate Rejected or Cancelled Report to New Draft | Reporter | `BR-RPT-016`, `BR-RLC-005`..`006`, `BR-RET-001`..`002` |
| `UC-AI-001` | Analyze and Match Report | AI Service | `BR-AI-001`..`013` |
| `UC-AI-002` | Re-analyze Edited Pending Report | AI Service | `BR-RPT-009`..`012`, `BR-AI-020` |
| `UC-AI-003` | Re-evaluate Ticket after Confirmed membership changes | AI Service / Reviewer | `BR-AI-014`, `BR-AI-015` |
| `UC-REV-001` | Review Pending Report | Reviewer | `BR-ROLE-004`, `BR-REV-001`..`010` |
| `UC-REV-002` | Confirm Report into Existing Ticket | Reviewer | `BR-GEN-005`, `BR-TKT-001`, `BR-NOT-004` |
| `UC-REV-003` | Confirm New Ticket | Reviewer | `BR-TKT-008`..`013` |
| `UC-REV-004` | Reject Pending Report | Reviewer | `BR-REV-006`..`009` |
| `UC-REV-005` | Correct Confirmed Report (Retired) | — | [ADR 0012](decisions/0012-retire-confirmed-report-correction.md) |
| `UC-REV-006` | Change Responsible Departments | Reviewer | `BR-TKT-004`, `BR-DEP-004`..`007`, `BR-ROLE-004` |
| `UC-REV-007` | Merge Duplicate Active Tickets | Reviewer | `BR-REV-011`..`14` |
| `UC-REV-008` | Edit Active Ticket Metadata | Reviewer | `BR-REV-015` |
| `UC-REV-009` | Move Confirmed Report | Reviewer | `BR-REV-016`, `BR-REV-019` |
| `UC-REV-010` | Split Confirmed Reports into New Ticket | Reviewer | `BR-REV-017`..`019` |
| `UC-REV-011` | Detach and Reject Confirmed Report | Reviewer | `BR-REV-020`..`022` |
| `UC-PUB-001` | Browse Public Feed | Authenticated User (@ku.th) | `BR-PUB-001`..`003` |
| `UC-PUB-002` | Search / Filter / Paginate Tickets | Authenticated User (@ku.th) | `BR-PUB-004`..`007` |
| `UC-PUB-003` | View Ticket Detail | Authenticated User (@ku.th) | `BR-PUB-008`, `BR-PUB-010` |
| `UC-PUB-004` | View Public Report Detail | Authenticated User (@ku.th) | `BR-PUB-009`, `BR-RLC-008` |
| `UC-PUB-005` | View Reporter Public Profile | Authenticated User (@ku.th) | `BR-AUTH-009`, `BR-AUTH-010` |
| `UC-MAP-001` | View Tickets on Campus Map | Authenticated User (@ku.th) | `BR-PUB-001`, `BR-AUTH-003` |
| `UC-THR-001` | Request Additional Information | Assigned Department Staff | `BR-THR-001`..`006`, `BR-STA-002`, `BR-STA-004` |
| `UC-THR-002` | Respond in Ticket Thread | Confirmed Reporter / Assigned Department Staff | `BR-THR-001`..`005` |
| `UC-DEP-001` | View Department Work Dashboard | Department Staff | `BR-ROLE-003`, `BR-ROLE-005` |
| `UC-TKT-001` | Start Ticket Work | Department Staff | `BR-STA-001`, `BR-ROLE-005` |
| `UC-TKT-002` | Request Information During Work | Assigned Department Staff | `BR-STA-002`, `BR-STA-004` |
| `UC-TKT-003` | Resume Work | Department Staff | `BR-STA-006` |
| `UC-DEP-002` | Record Department Action | Department Staff | `BR-AUD-001`, `BR-ROLE-005` |
| `UC-DEP-003` | Confirm Department Completion | Department Staff | `BR-DEP-001`..`003`, `BR-DEP-009` |
| `UC-DEP-005` | Undo Department Completion | Department Staff | `BR-DEP-009`, `BR-DEP-010`, `BR-STA-009`, `BR-TKT-012`, `BR-AUD-007` |
| `UC-TKT-004` | Auto Resolve Ticket | System | `BR-STA-005`, `BR-STA-009`, `BR-DEP-003`, `BR-DEP-007` |
| `UC-AFF-001` | Mark / Unmark Affected | Authenticated User | `BR-AFF-001`..`007` |
| `UC-FBK-001` | Submit Multi-dimensional Feedback | Reporter | `BR-FBK-001`..`009` |
| `UC-FBK-002` | Edit Feedback (Retired) | — | [ADR 0016](decisions/0016-immutable-feedback-submission.md) |
| `UC-NOT-001` | Send Major Event Email | System | `BR-NOT-001`..`005` |
| `UC-ADM-001` | Manage User Access | Global and Campus Administrators | `BR-ROLE-001`..`003`, `BR-ROLE-007` |
| `UC-ADM-002` | Manage Categories | Administrator | Soft-disable preserves history |
| `UC-ADM-003` | Manage Departments | Campus Administrator | `BR-ROLE-003` |
| `UC-ADM-004` | Manage Campus Locations | Campus Administrator | `BR-GEN-003` |
| `UC-ADM-005` | View System Analytics | Global and Campus Administrators | `BR-ANL-001`..`006`, `BR-ANL-008` |
| `UC-ADM-006` | Configure Triage LLM Model | Administrator | `BR-ROLE-002`, [ADR 0029](decisions/0029-admin-triage-llm-model-selector.md) |
| `UC-DEP-004` | View Department Analytics | Department Staff | `BR-ANL-001`..`007` |

---

## 3. Authentication & Identity

### `UC-AUTH-001` — Login with Google OAuth 2.0 (`@ku.th`)
* **Preconditions:** User is unauthenticated.
* **Main Flow:**
  1. User initiates login.
  2. System redirects to the configured Authentication Provider (**Google OAuth 2.0** restricted to `@ku.th` in MVP per `BR-AUTH-001`, behind the pluggable `AuthProvider` boundary per `BR-AUTH-004`).
  3. Provider authenticates the identity and returns verified claims (`provider_subject_id`, verified `@ku.th` email, hosted domain, real name).
  4. System loads or provisions the user account, roles, and single department membership.
  5. System grants actions according to active roles.
* **Alternative:** Authentication failure or a disallowed domain denies campus reads and writes.

### `UC-USR-001` — Set or Change Username
* **Main Flow:** User submits a new `username` → System validates uniqueness (`BR-AUTH-006`) → Saves change → All historical public Reports immediately reflect the updated `username` (`BR-AUTH-008`).
* **Alternative:** Duplicate username is rejected with a validation error (`409` / `422`).

---

## 4. Report Lifecycle Use Cases

### `UC-RPT-001` — Save / Resume Draft Report
* **Primary Actor:** Reporter (authenticated).
* **Save Flow:** Reporter enters partial or complete report fields → clicks Save Draft → System persists Report as `DRAFT` with `created_at` and `updated_at` → Reporter may close and return later.
* **Resume Flow:** Reporter opens their Draft list → loads Draft → edits further → saves again or submits (`UC-RPT-002`).
* **Retention:** Any Report remaining `DRAFT` for 30 days from `created_at` is purged automatically (`BR-RET-001`).

### `UC-RPT-002` — Submit Report
* **Primary Actor:** Reporter; **Supporting Actor:** AI Service.
* **Preconditions:** Authenticated; non-empty `title` (`1–200` chars) and `description`; Location with Map Point (`lat`, `lng`); `1–5` images, each `≤ 10 MB`, `.png`/`.jpg`/`.jpeg`.
* **Main Flow:**
  1. Reporter submits a `DRAFT` or new report form.
  2. System validates required fields and media constraints, strips EXIF metadata, assigns `report_number`, sets `version = 1`, and transitions Report to `PENDING_REVIEW`.
  3. System invokes AI (`UC-AI-001`) with Images + Title + Description + Location + active open Tickets.
  4. AI produces Category + Confidence, Severity, Recommended Department(s), Active Ticket Matching (`MATCHED` candidate(s) or `NO_MATCH` → unpublished `Ticket Candidate`), and optional rephrased title suggestion.
  5. Reporter can view preliminary AI output; Report enters Reviewer queue.
* **Alternative (AI Failure):** Report remains `PENDING_REVIEW`; System logs `AIAnalysisRun(status=FAILED)`; Reviewer can complete triage manually (`BR-GEN-008`, `BR-AI-020`).
* **Postcondition:** Report is `PENDING_REVIEW`; no final `report.ticket_id` link exists yet.

### `UC-RPT-003` — Edit Pending Report
* **Primary Actor:** Reporter (owner).
* **Preconditions:** Report status is `PENDING_REVIEW`; no Reviewer final decision has occurred.
* **Main Flow:**
  1. Reporter edits Title, Description, Images, or Location.
  2. System validates input, strips EXIF on new images, increments `report.version`, and persists changes.
  3. System marks prior AI analysis runs `is_outdated = true` and triggers `UC-AI-002`.
  4. Report remains `PENDING_REVIEW`.
* **Concurrency Alternative:** If a Reviewer already had the Report open at version `N`, their confirmation/rejection attempt fails with `409 STALE_REPORT_VERSION`, forcing a reload (`BR-RPT-012`).
* **Alternative:** If Reviewer confirmed/rejected before save completes, edit is rejected (`409`).

### `UC-RPT-004` — Cancel Pending Report
* **Primary Actor:** Reporter (owner).
* **Preconditions:** Report is `PENDING_REVIEW` and not yet decided by a Reviewer.
* **Main Flow:** Reporter clicks Cancel → System verifies latest status → transitions Report to `CANCELLED`, records `cancelled_at`, removes from Reviewer queue, writes Audit Log.
* **Retention:** Purged 30 days after `cancelled_at` (`BR-RET-002`).
* **Alternative:** Already `CONFIRMED` or `REJECTED` → cancellation rejected.

### `UC-RPT-005` — Add Report from Existing Active Ticket
* **Primary Actor:** Reporter.
* **Preconditions:** Target Ticket is **Active** (`CONFIRMED`, `IN_PROGRESS`, `WAITING_INFORMATION`).
* **Main Flow:** Reporter opens Ticket Detail → chooses "Report this issue too" → System stores `requested_target_ticket_id` as a non-binding hint → Reporter fills normal report fields and submits (`PENDING_REVIEW`) → AI analyzes → Reviewer may confirm into the hinted ticket, choose another Active Ticket, create a New Ticket, or Reject (`BR-RPT-015`, `BR-REV-005`).
* **Alternative:** If Target Ticket becomes Final before Reviewer confirms, linking to that Ticket is forbidden (`BR-TKT-005`).

### `UC-RPT-006` — Duplicate Rejected or Cancelled Report to New Draft
* **Preconditions:** An authenticated Reporter owns a `REJECTED` or `CANCELLED` Report.
* **Main Flow:** The Reporter chooses Duplicate as a New Draft in My Reports. The system copies the Report content and independently stores copies of the sanitized images, audits the operation, and opens the new Draft for editing or submission. If the preset campus location was disabled, the new Draft keeps the pin and location text with no preset reference.
* **Failure:** A missing or non-owned source returns `404 NOT_FOUND`. The system shows an error and rolls back Draft creation if copying or saving fails.
* **Retention:** Draft retention starts at duplication. The source and its images keep their original lifecycle and retention.

---

## 5. AI Use Cases

### `UC-AI-001` — Analyze and Match Report
* **Preconditions:** Report is `PENDING_REVIEW`.
* **Main Flow:** Receive Images + Description + Location + active Categories/Departments + shortlisted Active Tickets → Generate Report Title → Classify Category + Confidence % (+ optional Alternative) → Assess Severity + rationale → Recommend Department(s) → Compare against Active Tickets using Image + Description + Location → Return `MATCHED` (ranked Active Ticket IDs + similarity %) or `NO_MATCH` (Ticket Candidate draft Title/Summary/Category/Severity/Departments) → Persist recommendation for Reviewer.

### `UC-AI-002` — Re-analyze Edited Pending Report
* **Trigger:** Reporter saves an edit to a `PENDING_REVIEW` Report (`UC-RPT-003`).
* **Main Flow:** Mark previous `AIAnalysisRun` records `is_outdated = true` → Execute fresh analysis against latest Report version → Persist new run → Reviewer views latest run as current recommendation.
* **Exception:** AI failure records `FAILED` without blocking manual review.

### `UC-AI-003` — Re-evaluate Ticket after Confirmed membership changes
* **Trigger:** Confirmed membership changes on an existing Active Ticket through attachment, Move, Split, or Detach and Reject (`UC-REV-002`, `UC-REV-009` through `UC-REV-011`).
* **Main Flow:**
  1. Inside the triggering transaction (while holding `FOR UPDATE` on the Ticket row), increment `tickets.reevaluation_revision`, mark prior unreviewed `ticket_ai_reevaluations` rows `is_outdated = true`, and create a new `ticket_ai_reevaluations(status = 'PENDING', ticket_revision = <new_revision>)` row.
  2. After commit, invoke AI Gateway with all Confirmed Reports for that revision snapshot → Re-evaluate suggested Ticket severity factors and computed result (without auto-escalating purely on count, `BR-AI-013`), Ticket Title/Summary, and Responsible Department recommendations → Update that specific `reevalId` row to `COMPLETED` (or `FAILED` with `error_message` on outage, preserving the confirmed Report and Ticket intact).
  3. When a Reviewer applies or dismisses `reevalId`, lock the Ticket row `FOR UPDATE` and verify Active Ticket, Ticket-level Separation of Duties, `status == 'COMPLETED'`, `is_reviewed == false`, and **`is_outdated == false && ticket_revision == ticket.reevaluation_revision`** (`409 STALE_REEVALUATION` if superseded). On apply, compute and save the Ticket assessment from the supplied factors or the completed run’s stored factors. If department assignments change on apply, apply the exact `UC-REV-006` completion-preservation and Auto-`RESOLVED` rules (`BR-DEP-005`..`007`).

---

## 6. Reviewer Use Cases

### `UC-REV-001` — Review Pending Report
* **Preconditions:** Report is `PENDING_REVIEW`; Actor holds `REVIEWER`; Actor is **not** `report.reporter_id` (`BR-ROLE-004`).
* **Main Flow:** The Reviewer Queue shows eligible pending Reports and Tickets and their counts. Open an eligible Report → Display current `version`, `updated_at`, Description, Images, Location, latest AI recommendation & status, and candidate Active Tickets → Reviewer inspects/overrides Category, four severity factors, Departments, Title/Summary, and Matching → Reviewer proceeds to `UC-REV-002`, `UC-REV-003`, or `UC-REV-004`.
* **Alternatives:** Direct operational URLs and self-review mutations for the caller’s own pending Report or confirmed Ticket return `403 SEPARATION_OF_DUTIES_VIOLATION`. The caller can use `/my-reports` or public Ticket detail. A concurrent Report update forces refresh (`409 STALE_REPORT_VERSION`).

### `UC-REV-002` — Confirm Report into Existing Ticket
* **Preconditions:** Report is `PENDING_REVIEW` at expected `version`; target Ticket is **Active**; Reviewer is **neither** the Reporter of the pending Report **nor** a Confirmed Reporter of the target Ticket (`BR-ROLE-004` two-level Separation of Duties); Reviewer provides verified `reportTitle`, active `categoryId`, four `severityFactors`, and `≥ 1` active `departmentIds`.
* **Main Flow:** Verify target Ticket is Active and passes two-level Separation of Duties → Transition Report to `CONFIRMED`, set `report.ticket_id`, and save `reportTitle` (without overwriting the existing Ticket's canonical `categoryId`, `severity`, severity assessment, `departments`, `title`, or `summary`) → Append `REPORT_ATTACHED` Public Activity Event → Record `CONFIRM` Audit Log including verified `categoryId`, computed `severity`, factors, risk score, safety override, `departmentIds`, and AI `overrides` flags (`BR-AUD-005`) → Trigger `UC-AI-003` Ticket Re-evaluation (failures are isolated to `ticket_ai_reevaluations` and never roll back confirmation) → Dispatch `CONFIRMED_EXISTING_TICKET` Major Event Email to Reporter (`UC-NOT-001`).
* **Alternative:** If target Ticket became Final before confirm (`409 TICKET_IS_FINAL`), prompt Reviewer to pick another Active Ticket or confirm a New Ticket.

### `UC-REV-003` — Confirm New Ticket
* **Preconditions:** Report is `PENDING_REVIEW` at expected `version`; Reviewer provides Final Category, four severity factors, Final Report Title, Final Ticket Title/Summary, and **≥ 1 Responsible Department**; Reviewer is not Reporter of the Report.
* **Main Flow:** Compute severity and its policy snapshot → Assign `ticket_number` → Create operational Ticket in status `CONFIRMED` (immediately public) → Transition Report to `CONFIRMED` linked to new Ticket → Create `TICKET_CONFIRMED` Public Activity Event → Write `CONFIRM` Audit Log with AI `overrides` flags → Dispatch `CONFIRMED_NEW_TICKET` Major Event Email to Reporter.

### `UC-REV-004` — Reject Pending Report
* **Preconditions:** Report is `PENDING_REVIEW` at expected `version`; Reviewer is not Reporter of the Report; non-empty `rejection_reason` provided (e.g., Out of Scope, Non-actionable, Sensitive Information, Reviewer discretion).
* **Main Flow:** Transition Report to `REJECTED` (Final State) → Keep the Report private with no Ticket link → Write Audit Log and queue `REPORT_REJECTED` for the Report owner.

### `UC-REV-005` — Correct Confirmed Report (Retired)

Retired by [ADR 0012](decisions/0012-retire-confirmed-report-correction.md). Confirmed Report content and display title are read-only.

### `UC-REV-006` — Change Responsible Departments
* **Preconditions:** Ticket is **Active**; Actor is `REVIEWER` and not a Reporter of the Ticket; resulting department list has `≥ 1` department.
* **Add Flow:** Add new Department(s) with `is_completed = false`; retain `is_completed` state of existing departments (`BR-DEP-005`, `BR-DEP-006`); log `DEPARTMENT_ADDED` activity and audit entry.
* **Remove Flow:** Remove Department(s); retain `is_completed` state of remaining departments; log `DEPARTMENT_REMOVED`; **if all remaining assigned Departments are now complete, immediately invoke `UC-TKT-004` Auto Resolve (`BR-DEP-007`)**.
* **Alternative:** Final Ticket → department edits rejected (`409`).

### `UC-REV-007` — Merge Duplicate Active Tickets
* **Preconditions:** Source and Target are distinct **Active Tickets**; Actor holds `REVIEWER` and is not a Confirmed Reporter of either Ticket (`BR-REV-011`..`012`).
* **Main Flow:**
  1. Reviewer opens `/reviewer/tickets/merge`, selects Source Ticket and Target Ticket, and optionally requests AI merge synthesis (`POST /api/v1/reviewer/tickets/merge/preview` → `apps/ai` `POST /v1/triage/merge-tickets`).
  2. Reviewer reviews/overrides merged Title, Summary, Category, four severity factors, and Responsible Departments (`≥ 1` active Department).
  3. System locks both Ticket rows in sorted UUID order (`FOR UPDATE`), verifies both remain Active, moves Confirmed Reports, retargets pending `requested_target_ticket_id` hints and `email_notification_logs`, merges `ticket_affected_users` idempotently, updates Target fields including the computed severity assessment & Departments (preserving completed retained Departments and evaluating `BR-DEP-007` Auto-`RESOLVED`), appends a `REPORT_ATTACHED` activity on Target, permanently deletes the Source Ticket row (cascading Source assignments, activities, thread messages, feedback, reevaluations, and `ticket_embeddings`), writes `MERGE_TICKETS` audit entries for both Tickets, and refreshes Target `ticket_embeddings` post-commit (`ADR 0017`).
* **Alternative:** AI preview outage returns `503` without blocking manual editing and merge submission; if either Ticket became `RESOLVED`, reject with `409 TICKET_IS_FINAL`.

### `UC-REV-008` — Edit Active Ticket Metadata

* **Preconditions:** Active Reviewer session and an Active Ticket with no Confirmed Report owned by the Reviewer (`BR-REV-015`).
* **Main Flow:** Reviewer opens the Ticket editor, updates Title, Summary, Category, or severity factors, and saves the complete metadata. A factor edit counts as a change even when the computed severity level stays the same. The system locks and checks the Ticket, validates the fields, and returns its saved metadata. A changed edit increments the AI re-evaluation revision, marks unreviewed runs outdated, records a public activity and audit diff, and refreshes the embedding after commit.
* **Alternatives:** Identical values preserve the current Ticket and produce no events. A resolved Ticket returns `409 TICKET_IS_FINAL`. A Confirmed Reporter receives `403 SEPARATION_OF_DUTIES_VIOLATION`. Invalid field values return `422 VALIDATION_ERROR`. A valid Category UUID that references a missing or inactive category returns `422 CATEGORY_UNAVAILABLE`.

### `UC-REV-009` — Move Confirmed Report
* Reviewer chooses a different Active Target for a Confirmed Report. Both Tickets and the moved Report must pass Separation of Duties. Source retains at least one Confirmed Report. If it has only one, offer Merge with Source prefilled.
* Commit membership change, activities, audit, and notification snapshot together. Dispatch AI re-evaluation and embedding refresh for both Tickets after commit.

### `UC-REV-010` — Split Confirmed Reports into New Ticket
* Reviewer selects 1 to N−1 Confirmed Reports from an eligible Active Source, chooses the primary location Report, and confirms the new Ticket fields including four severity factors. The system computes and persists the new Ticket assessment. Optional AI Preview is read-only and has a manual fallback.
* Commit the new Confirmed Ticket, incomplete assignments, moved Reports, activities, audit, and owner notifications together. Dispatch Source re-evaluation and refresh both Ticket embeddings after commit.

### `UC-REV-011` — Detach and Reject Confirmed Report

* An active Reviewer opens an Active Ticket, selects a Confirmed Report, and enters a private rejection reason. Under the Ticket lock, check Ticket Separation of Duties before checking final status. Verify current Report membership and Report Separation of Duties before validating the reason.
* Reject and detach the Report, audit both entities, and queue the owner's rejection email atomically. When other Confirmed Reports remain, invalidate unsent confirmation and reassignment emails for the detached Report in the same transaction, publish a generic detachment activity and dispatch AI re-evaluation and embedding refresh. Public Report visibility and Reporter thread access follow current membership.
* If the Report is the last one, require explicit confirmation (`409 CONFIRM_VOID_REQUIRED` otherwise). Permanently delete the empty Ticket, preserve notification history with null Ticket references, and sweep cascaded evidence and private thread objects after commit.

---

## 7. Campus Access & Map Use Cases

Every use case in this section has actor **Authenticated User (@ku.th)** and requires an active session. A signed-out visitor goes to login, with query and fragment preserved on non-root return links.

* **`UC-PUB-001` — Browse Public Feed:** The campus feed displays Active Tickets by default, sorted `confirmed_at DESC`.
* **`UC-PUB-002` — Search / Filter / Paginate Tickets:** Search across Ticket ID, Title, Description, Location, Category, Department; filter by Status, Severity, Category, Department, Date, Location; page size `25`/`50`/`100`; desktop 5 cards/row.
* **`UC-PUB-003` — View Ticket Detail:** Shows core Ticket fields, Responsible Departments, linked Confirmed Reports (thumbnail + AI Report Title), Report Count, Affected Count, Public Activity Timeline, Resolution Info, and Aggregate Feedback Rating. Excludes Additional Information Thread (`BR-PUB-010`).
* **`UC-PUB-004` — View Public Report Detail:** For `CONFIRMED` Reports only — shows Reporter's current Username, Description, EXIF-stripped Images, and Location.
* **`UC-PUB-005` — View Reporter Public Profile:** Shows Username and public (`CONFIRMED`) Report history; excludes all private SSO/PII attributes (`BR-AUTH-010`).
* **`UC-MAP-001` — View Tickets on Campus Map:** Displays Public Tickets as interactive map markers within the selected campus; clicking a marker opens Ticket summary/detail.

---

## 8. Additional Information Thread Use Cases

### `UC-THR-001` — Request Additional Information
* **Primary Actor:** Active non-Admin assigned `DEPARTMENT_STAFF`. An eligible staff member who owns a Confirmed Report on the Ticket receives `403 SEPARATION_OF_DUTIES_VIOLATION`. Other ineligible callers receive `403 THREAD_ACCESS_DENIED`.
* **Preconditions:** Ticket status MUST be **`CONFIRMED` or `IN_PROGRESS`** (`409 TRANSITION_FORBIDDEN` if already `WAITING_INFORMATION` or `RESOLVED`; follow-up questions while already `WAITING_INFORMATION` use `UC-THR-002` instead).
* **Main Flow:** Actor confirms opening without entering text → Ticket becomes `WAITING_INFORMATION` and records a `SESSION_OPENED` marker, audit entry, and public status event → distinct active Confirmed Reporters receive a link without private content. Resume records `SESSION_CLOSED` in the same transaction.

### `UC-THR-002` — Respond or Follow Up in Ticket Thread
* **Primary Actor:** Authorized Thread Participant (Confirmed Reporter of the Ticket or assigned `DEPARTMENT_STAFF`; never `ADMINISTRATOR`, inactive users, or outsiders).
* **Preconditions:** Ticket status MUST be **`WAITING_INFORMATION`** to post new messages (`409 THREAD_READ_ONLY` in any other state). In `IN_PROGRESS`, authorized participants have read-only access to prior messages when message history exists; in `CONFIRMED` and `RESOLVED`, the Thread is hidden/closed.
* **Main Flow:** Participant reads private Thread → posts text, up to five images, or both (if author has a Confirmed Report on the Ticket, `authorRole` is recorded as `REPORTER`) → Message saved privately + Audit Log written (no email or additional `STATUS_CHANGED` activity) → Other authorized participants can read and reply while Ticket remains `WAITING_INFORMATION`. Participants see the retention notice in chat and read-only history. Resolution hides the thread immediately and schedules deletion. Unauthorized users receive `403 THREAD_ACCESS_DENIED` and anonymous visitors receive `401 UNAUTHENTICATED`. Inaccessible image reads return `404`.

---

## 9. Department & Ticket Operation Use Cases

* **`UC-DEP-001` — View Department Work Dashboard:** Authenticated `DEPARTMENT_STAFF` (single Department) sees searchable, filterable Active and Resolved Tickets assigned to their Department. The Active tab offers “ทั้งหมด”, “รอหน่วยงานเราทำ”, and “หน่วยงานเราเสร็จสิ้นแล้ว (รอหน่วยงานอื่น)”. Lists and all four summary counters omit Tickets where the caller is a Confirmed Reporter. The counters cover the entire eligible queue independently of search, filters, and pagination. Direct workspace URLs for those assigned Tickets return `403 SEPARATION_OF_DUTIES_VIOLATION` (`BR-ROLE-005`). The caller can use public Ticket detail and access the private thread as an eligible Reporter.
* **`UC-TKT-001` — Start Ticket Work:** Ticket is `CONFIRMED`; Responsible Department Staff (not Reporter) starts work → Ticket transitions to `IN_PROGRESS` → Public Activity + Audit recorded.
* **`UC-TKT-002` — Request Information During Work:** Eligible assigned Department Staff requests clarification from `CONFIRMED` or `IN_PROGRESS` → creates Thread request (`UC-THR-001`), transitions Ticket to `WAITING_INFORMATION`, emails Reporters.
* **`UC-TKT-003` — Resume Work:** Ticket is `WAITING_INFORMATION`; Responsible Department Staff (not Reporter) resumes work → Ticket transitions to `IN_PROGRESS` → private closing marker, public activity, and audit committed together.
* **`UC-DEP-002` — Record Department Action:** Responsible Department Staff (not Reporter) records operational updates, notes, and permitted evidence images → recorded on Public Activity Timeline + Audit Log → Queue `DEPARTMENT_ACTION` email with the progress description and bound evidence for distinct active Confirmed Reporters.
* **`UC-DEP-003` — Confirm Department Completion:** Ticket is `IN_PROGRESS`; Responsible Department Staff (not Reporter) confirms their Department's completion (with optional note) → System marks that department `is_completed = true` → Logs `DEPARTMENT_COMPLETED` → Checks all Responsible Departments: if incomplete remain, Ticket stays `IN_PROGRESS`; if all complete, immediately invokes `UC-TKT-004`.
* **`UC-DEP-005` — Undo Department Completion:** Any eligible staff member of a completed Responsible Department on an `IN_PROGRESS` or `WAITING_INFORMATION` Ticket supplies a trimmed public reason of 1–2,000 Unicode code points without NUL. The system locks the Ticket, clears that Department’s completion fields, appends `DEPARTMENT_COMPLETION_REVERTED` with the reason, and audits prior completion metadata. Ticket status and private thread access are preserved. Undo queues no email. A Final Ticket returns `409 TICKET_IS_FINAL` and an incomplete assignment returns `409 NOT_COMPLETED`.
* **`UC-TKT-004` — Auto Resolve Ticket (System):** Triggered when all Responsible Departments complete (`UC-DEP-003`) OR an incomplete department is removed leaving all remaining departments complete (`UC-REV-006`) → Transitions Ticket immediately to `RESOLVED` (sole Final State) → Records `resolved_at` and `AUTO_RESOLVED` activity → Locks new Reports, Mark Affected, and Department edits → Queues `RESOLVED` Major Event Email to distinct active Confirmed Reporters with completion notes and evidence from currently assigned completed departments → Opens Feedback (`UC-FBK-001`).

---

## 10. Affected User, Feedback & Notification Use Cases

* **`UC-AFF-001` — Mark / Unmark Affected:** Authenticated non-Admin user toggles affected status on an **Active Ticket** (unique per `(ticket_id, user_id)`). Final Tickets (`RESOLVED`) freeze historical count. Affected-only users do not receive Major Event Emails.
* **`UC-FBK-001` — Submit Multi-dimensional Feedback:** Reporter with a `CONFIRMED` Report in a **`RESOLVED`** Ticket submits four binary verdicts, selects at least one reason per dissatisfied operational dimension, and may add a comment → Reporter confirms the permanent submission → System saves one immutable Feedback Set per Reporter per Ticket, recalculates satisfaction rates and reasons, and shows the caller a read-only receipt.
* **`UC-FBK-002` — Edit Feedback (Retired):** [ADR 0016](decisions/0016-immutable-feedback-submission.md) retires editing. Historical `UPDATE_FEEDBACK` audit entries remain available.
* **`UC-NOT-001` — Send Major Event Email (System):** Queues a private content snapshot at commit and sends multipart email asynchronously for confirmations, rejection, Report reassignment, each opening request into `WAITING_INFORMATION`, department progress updates, and auto-resolution. Recipients follow `BR-NOT-004` and `BR-NOT-005`. Delivery failures leave the triggering action committed.

---

## 11. Administrator & Analytics Use Cases

* **`UC-ADM-001` — Manage Users / Roles / Permissions:** Global Admin lists all users and changes administrator appointments or account activation. Promotion clears prior operational access after explicit confirmation when Reviewer or Department Staff will be removed. Demotion restores Reporter alone. Campus Admin lists associated non-Admin accounts and can search active non-Admin accounts across campuses. Listing and role edits use the configured OAuth email domain, which defaults to `ku.th` and permits other domains in loopback wildcard mode. Campus Admin can toggle Reporter and Reviewer and assign or remove Department Staff within their own campus. The user must retain at least one role, and a different operational campus locks editing until its administrator unassigns the user.
* **`UC-ADM-002` — Manage Categories:** Add, edit, or soft-disable Categories (disabled categories cannot be assigned to new Reports/Tickets but remain readable on historical records).
* **`UC-ADM-003` — Manage Departments:** Campus Admin adds, edits, or soft-disables departments in the assigned campus and defines their responsibility scopes. Staff assignments follow UC-ADM-001.
* **`UC-ADM-004` — Manage Campus Locations:** Campus Admin adds, edits, or soft-disables locations in the assigned campus (Buildings, Common Areas, Roads, Activity Plazas, Service Points, Landmarks) with coordinates.
* **`UC-ADM-005` — View System Analytics:** System-wide dashboard separating Tickets, Reports, Affected Users, Review Time, Resolution Time, Total Lead Time, Overall Satisfaction with sample counts, anonymous dissatisfaction reasons for the selected period, and per-Department Performance.
* **`UC-ADM-006` — Configure Triage LLM Model:** Exclusive Administrator selects the active Triage LLM model from the server-configured Gemini allowlist (`GET`/`PATCH /api/v1/admin/ai-settings/model`), audited via `audit_logs`, while the embedding model remains locked (`ADR 0029`).
* **`UC-DEP-004` — View Department Analytics:** Department Staff view Ticket Count, Active/Resolved breakdown, Average Resolution Time, Overall Satisfaction with sample counts, anonymous dissatisfaction reasons, and linked Report Count scoped strictly to their own Department.

---

## 12. State-Related Use Case Summary

### Report State Flow
```text
UC-RPT-001 (Save Draft) ──▶ DRAFT ──(30d purge)
                              │
                   UC-RPT-002 (Submit)
                              ▼
                        PENDING_REVIEW ◀── UC-RPT-003 (Edit → version++ & UC-AI-002)
                       ╱      │       ╲
     UC-REV-002/003   ╱   UC-REV-004   ╲  UC-RPT-004
         (Confirm)   ▼     (Reject)     ▼  (Cancel)
                 CONFIRMED  REJECTED  CANCELLED ──(30d purge)
```

### Ticket State Flow
```text
Ticket Candidate (Unpublished)
      │ UC-REV-003 (Confirm New Ticket)
      ▼
  CONFIRMED ───────(UC-TKT-001 Start)────────▶ IN_PROGRESS
        │                                        │      │
        └──(UC-THR-001 / UC-TKT-002)──▶ WAITING_INFORMATION ◀──┘ (UC-TKT-002)
                                          │      │                     │
                                          │      └──(UC-TKT-003 Resume)┘
                                          │                            │
                (UC-REV-006 → UC-TKT-004) │                            │ (UC-DEP-003 / UC-REV-006 → UC-TKT-004)
                                          └──────────▶ RESOLVED ◀──────┘
                                                     [Sole Final]
```

## Campus selection and administration

- At first login, require non-Admins with no home campus to choose an active one. Profile Settings lets them change it. A disabled home campus falls back to an active campus and prompts a profile update.
- Public Feed defaults to the home campus and offers All Campuses. The campus map displays one campus at a time. My Reports and public reporter history show all campuses and support filtering. Campus badges identify incident records.
- New Report defaults to the active home campus, or the ticket’s campus for Report this issue too. Switching clears the preset, map pin and target hint. Pending edits require a new location and retain optimistic locking. Duplicate Final Report to Draft falls back from a disabled campus to the active home campus or first active campus and clears location fields.
- Review, Department Work, and private threads retain existing role and participation restrictions. Reviewer workspaces display and use the Reviewer’s sole assigned campus. Department Staff assignments on the same account must belong to that campus. Campus Administrators own campus-specific administration. Global Administrators manage the campus registry.
