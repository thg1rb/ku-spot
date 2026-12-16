# KU Spot — Business Rules Specification (Requirement Freeze 1)

> **Source of Truth:** Derived from **Requirement Freeze 1 (V4)** and mirrored across [docs/brd.md](brd.md) and [docs/use-cases.md](use-cases.md). Every validation, authorization guard, API contract, and test case must reference these canonical `BR-*` rule IDs.

---

## 1. Rule ID Convention

```text
BR-<DOMAIN>-<NUMBER>
```

---

## 2. Core Domain Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-GEN-001` | KU Spot focuses on physical issues, infrastructure, spaces, assets, and shared services inside the university. |
| `BR-GEN-002` | Personal complaints, disciplinary matters, harassment, and interpersonal conflicts are out of scope. |
| `BR-GEN-003` | KU Spot supports the four main Kasetsart University campuses under ADR 0034. |
| `BR-GEN-004` | `Report` and `Ticket` are distinct entities with separate lifecycles. |
| `BR-GEN-005` | One `CONFIRMED` Report references **exactly one** Ticket. |
| `BR-GEN-006` | One Ticket must contain **at least one** `CONFIRMED` Report (when an Active Ticket is merged into another Active Ticket via [ADR 0017](decisions/0017-reviewer-ticket-merge.md), all Confirmed Reports move to Target and the empty Source Ticket is deleted). Moving the sole Confirmed Report returns `LAST_REPORT_USE_MERGE`; splitting must leave at least one Confirmed Report on Source. UC-REV-011 deletes the empty Active Ticket when the Reviewer explicitly confirms rejection of its last Report. |
| `BR-GEN-007` | AI operates strictly as Decision Support; humans hold final decision authority. |
| `BR-GEN-008` | AI failure must never cause Report submission to fail. |

---

## 3. User, Role & Separation of Duties

| Rule ID | Business Rule |
| --- | --- |
| `BR-ROLE-001` | Every user account must hold at least one role. A non-admin account may hold multiple roles simultaneously. |
| `BR-ROLE-002` | Both administrator roles are **exclusive**. Global Administrators have no campus assignment. Campus Administrators must have exactly one admin campus. Neither can hold department or reviewer assignments. Only Global Administrators can appoint or demote administrators or change account activation. Promotion clears operational roles and scopes, and demotion restores Reporter alone. The system audits both access states, protects the last active Global Administrator, and forbids self-demotion and self-suspension. |
| `BR-ROLE-003` | Department Staff have exactly one department and operate in its campus. Reviewers must have exactly one assigned campus and operate only there. An account with both operational roles must use the same campus for both. |
| `BR-ROLE-004` | A user who is a Reporter of a Report or Ticket must **never** use the `REVIEWER` role to act on that Report or Ticket. The Reviewer Queue excludes the caller’s own pending Reports and Tickets where the caller is a Confirmed Reporter, including their contributions to list and summary counts. Direct Reviewer workspace detail reads of those records are denied. |
| `BR-ROLE-005` | A user who is a Reporter of a Report or Ticket must **never** use the `DEPARTMENT_STAFF` role to perform operational actions on that Ticket. The Department Work Dashboard excludes Tickets where the caller is a Confirmed Reporter from its lists and summary counts. Direct workspace detail reads of those assigned Tickets are denied. |
| `BR-ROLE-006` | Operational actions on a Reporter's own Report/Ticket must be executed by a different user with the required role. Direct operational workspace reads and mutations that violate Separation of Duties return `403 SEPARATION_OF_DUTIES_VIOLATION`. Reporters retain access through `/my-reports` and public Ticket detail, including eligible private thread and feedback actions. |
| `BR-ROLE-007` | Both administrator roles are non-operational. Deny operational requests with `403 ADMIN_NON_OPERATIONAL`. |

---

## 4. Authentication & Public Identity

| Rule ID | Business Rule |
| --- | --- |
| `BR-AUTH-001` | MVP uses **Google OAuth 2.0 (`@ku.th`)** as the initial Authentication Provider (`hosted_domain == "ku.th"`). |
| `BR-AUTH-002` | All write and interactive actions require authentication. |
| `BR-AUTH-003` | Campus Feed, Ticket Detail, Confirmed Report Detail, Campus Map, Activity Timeline, Reporter Profile, master data, and campus evidence require an active `@ku.th` session. |
| `BR-AUTH-004` | The authentication boundary must be pluggable so additional providers (e.g., KU-ALL SSO) can be added in the future without changing domain logic. |
| `BR-AUTH-005` | Every user must have a `Username` as their public identity. |
| `BR-AUTH-006` | `Username` must be unique across the system. |
| `BR-AUTH-007` | Users can change their `Username`. |
| `BR-AUTH-008` | Historical public Reports must display the Reporter's **current** `Username`. |
| `BR-AUTH-009` | Public Profile displays the user's `Username` and public (`CONFIRMED`) Report history. |
| `BR-AUTH-010` | Real name, email, student ID, and academic department must never be exposed publicly unless strictly required (and never on public endpoints). |

---

## 5. Report Lifecycle Rules

Canonical states: `DRAFT`, `PENDING_REVIEW`, `CONFIRMED`, `REJECTED`, `CANCELLED`.

| Rule ID | Business Rule |
| --- | --- |
| `BR-RLC-001` | `DRAFT` is a persistent state; Reporters can resume, edit, and submit it later. |
| `BR-RLC-002` | Submitting a `DRAFT` (or new report form) transitions the Report to `PENDING_REVIEW`. |
| `BR-RLC-003` | `PENDING_REVIEW` can transition only to `CONFIRMED`, `REJECTED`, or `CANCELLED`. |
| `BR-RLC-004` | `CONFIRMED` is a Final State of a Report, with the audited Active Ticket exception in UC-REV-011. |
| `BR-RLC-005` | `REJECTED` is a Final State of a Report. |
| `BR-RLC-006` | `CANCELLED` is a Final Workflow State of a Report. |
| `BR-RLC-007` | Once `CONFIRMED`, a Report's status does not change as its parent Ticket status changes. |
| `BR-RLC-008` | A `REJECTED` Report is never linked to a Ticket and is never public. |
| `BR-RLC-009` | `CANCELLED` replaces immediate hard deletion of `PENDING_REVIEW` Reports to preserve an audit trail. |
| `BR-RLC-010` | Reporters cannot edit or cancel a Report once it is `CONFIRMED` or `REJECTED`. |

---

## 6. Report Creation & Edit Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-RPT-001` | A submitted Report must have a non-empty `title` (`1–200` chars) and non-empty `description` (both optional in `DRAFT`; see [ADR 0008](decisions/0008-reporter-authored-report-title.md)). |
| `BR-RPT-002` | A submitted Report must have an active campus and a Location with a mandatory Map Point inside its campus bounds. |
| `BR-RPT-003` | A submitted Report must attach at least **1** and at most **5** images. |
| `BR-RPT-004` | Each uploaded image must be `≤ 10 MB`. |
| `BR-RPT-005` | Only `.png`, `.jpg`, and `.jpeg` image formats are accepted (and EXIF metadata must be stripped prior to storage/serving). |
| `BR-RPT-006` | Reporters do not specify Category, Severity, or Department when creating a Report. |
| `BR-RPT-007` | Reporters provide a concise `title` on submission; AI may optionally suggest a rephrased `ai_generated_title` (and Reviewers may override it during verification; see [ADR 0008](decisions/0008-reporter-authored-report-title.md)). |
| `BR-RPT-008` | Only the owning Reporter may edit a Report’s `title`, `description`, and location while it is `DRAFT` or `PENDING_REVIEW`. Confirmed Report content and its display title are read-only for every role. |
| `BR-RPT-009` | Every saved edit to a `PENDING_REVIEW` Report must trigger a fresh AI analysis run. |
| `BR-RPT-010` | Previous AI analysis results must be marked `outdated` whenever a `PENDING_REVIEW` Report is edited. |
| `BR-RPT-011` | Reviewers may confirm or reject **only against the latest Report version**. |
| `BR-RPT-012` | If a Report changes after a Reviewer opens it, the system must reject stale decisions and force the Reviewer to reload and review the latest version. |
| `BR-RPT-013` | Reporters may cancel a `PENDING_REVIEW` Report before Reviewer confirmation/rejection. |
| `BR-RPT-014` | Reporters may initiate a new Report from an Active Ticket's detail page ("Report this issue too"). |
| `BR-RPT-015` | A Reporter-selected Target Ticket is an advisory hint only — never the final matching decision. |
| `BR-RPT-016` | Reporters may duplicate their own `REJECTED` or `CANCELLED` Reports into new `DRAFT` Reports with independent copies of their EXIF-stripped images. The original Report stays final and both records keep their own retention rules (`BR-RET-001`–`002`). A disabled preset location becomes a coordinate-only pin with the original location text on the new Draft. See [ADR 0022](decisions/0022-duplicate-final-report-to-draft.md). |

---

## 7. Report Retention Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-RET-001` | `DRAFT` Reports remaining in `DRAFT` for **30 days from `created_at`** must be purged/deleted. |
| `BR-RET-002` | `CANCELLED` Reports must be purged/deleted **30 days after `cancelled_at`**. |
| `BR-RET-003` | `DRAFT`/`CANCELLED` retention prevents unbounded storage growth from non-operational records. |
| `BR-RET-004` | `CONFIRMED` and `REJECTED` Reports are not subject to the 30-day purge rule under Freeze 1. |

---

## 8. Reviewer & Rejection Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-REV-001` | Reviewers act as the central authority for final Report triage. |
| `BR-REV-002` | Reviewers may override AI Category, Responsible Departments, Title/Summary, and Ticket Matching. They verify four severity factors, using fresh advisory AI factors or selecting the factors manually. The system computes the severity level, risk score, and safety override under Campus Default. |
| `BR-REV-003` | Reviewers may choose a different Existing Active Ticket instead of the AI-suggested candidate. |
| `BR-REV-004` | Reviewers may attach a Report to an Existing Active Ticket instead of confirming an AI-generated Ticket Candidate. |
| `BR-REV-005` | Reviewers may override the Reporter's requested Target Ticket (from `UC-RPT-005`). |
| `BR-REV-006` | Reviewers may reject a `PENDING_REVIEW` Report. |
| `BR-REV-007` | Rejecting a Report requires a non-empty `rejection_reason`. |
| `BR-REV-008` | Sensitive information (e.g., PII, personal attack, policy violation) is a valid reason to reject a Report. |
| `BR-REV-009` | Reviewers must never review, confirm, or reject a Report they submitted themselves. Exact pending Report lookup in the Reviewer workspace denies access to the caller’s own Report. |
| `BR-REV-010` | AI failure must never prevent Reviewers from reviewing, categorizing, matching, confirming, merging, or rejecting Reports/Tickets manually, or from editing Active Ticket metadata or reassigning Confirmed Reports. |
| `BR-REV-011` | Reviewers may merge one Active Source Ticket into a different Active Target Ticket (`sourceTicketId != targetTicketId`; Final `RESOLVED` Tickets cannot be merged; see [ADR 0017](decisions/0017-reviewer-ticket-merge.md)). |
| `BR-REV-012` | Reviewers must never merge Tickets when the caller is a Confirmed Reporter of either the Source Ticket or the Target Ticket (`403 SEPARATION_OF_DUTIES_VIOLATION`). |
| `BR-REV-013` | Merging transfers Confirmed Reports, pending hints, unique `ticket_affected_users`, and `email_notification_logs` from Source to Target, updates Target with Reviewer-verified fields (preserving retained completed Departments and evaluating `BR-DEP-007` Auto-`RESOLVED`), records `MERGE_TICKETS` audit logs for both Tickets, and permanently deletes the Source Ticket. |
| `BR-REV-014` | AI merge synthesis (`POST /v1/triage/merge-tickets`) is strictly advisory; Reviewers confirm final merged Title, Summary, Category, four severity factors, and Responsible Departments. |
| `BR-REV-015` | An active Reviewer may edit the Title, Summary, Category, and four severity factors of an Active Ticket if they are not a Confirmed Reporter of that Ticket. `RESOLVED` Tickets are immutable. |
| `BR-REV-016` | An active Reviewer may move a Confirmed Report between distinct Active Tickets when Source has at least two. The caller cannot be the Report owner or a Confirmed Reporter of either Ticket. |
| `BR-REV-017` | An active Reviewer may split a nonempty proper subset of Confirmed Reports from an Active Ticket they did not report. The Reviewer supplies canonical fields including all four severity factors, at least one distinct active Department, and a primary location Report from the selection. |
| `BR-REV-018` | Split AI Preview is optional and advisory. Only the selected Reports supply evidence, and an unavailable Preview leaves manual Split available. |
| `BR-REV-019` | Move and Split atomically preserve Report history, append neutral Source detachment and destination activities, audit both Tickets, and queue reassignment emails. Private thread eligibility follows current Confirmed membership and Ticket status. |
| `BR-REV-020` | An active Reviewer may detach and reject a Confirmed Report on an Active Ticket. Check Ticket Separation of Duties before final status and Report Separation of Duties before validating the required rejection reason. |
| `BR-REV-021` | If Confirmed Reports remain, the Ticket stays Active. The detached Report and images become private, Reporter thread access follows remaining Confirmed membership, and the neutral public activity contains no Report number, reason, or PII. Invalidate unsent confirmation and reassignment emails for the detached Report, queue the owner's rejection email, and start AI re-evaluation and embedding refresh. |
| `BR-REV-022` | Explicit confirmation under the Ticket lock permits rejection of the last Report and permanent deletion of the empty Active Ticket. Preserve email history, end unsent Ticket delivery, audit both entities, and sweep cascaded evidence and thread objects after commit. |

---

## 9. Active Ticket & Final Ticket Rules

* **Active Ticket States:** `CONFIRMED`, `IN_PROGRESS`, `WAITING_INFORMATION`
* **Final Ticket State:** `RESOLVED` *(sole Final Ticket state; `CANNOT_RESOLVE` is retired)*

| Rule ID | Business Rule |
| --- | --- |
| `BR-TKT-001` | Only **Active Tickets** can accept additional linked Reports. |
| `BR-TKT-002` | Only **Active Tickets** are eligible as AI Duplicate Matching candidates. |
| `BR-TKT-003` | Only **Active Tickets** can accept `Mark Affected` toggles. |
| `BR-TKT-004` | Only **Active Tickets** can have their Responsible Departments modified. |
| `BR-TKT-005` | Final Tickets cannot accept additional Reports. |
| `BR-TKT-006` | Final Tickets cannot be reopened. |
| `BR-TKT-007` | Final Tickets cannot have Responsible Departments modified. |
| `BR-TKT-008` | Every newly confirmed operational Ticket starts in `CONFIRMED`. |
| `BR-TKT-009` | A `Ticket Candidate` (created on AI `NO_MATCH`) is never public and has no operational status until Reviewer confirms. |
| `BR-TKT-010` | A Ticket may be assigned to **multiple** Responsible Departments (`≥ 1`). |
| `BR-TKT-011` | Tickets have **no Primary Department**; all assigned departments share responsibility equally. |
| `BR-TKT-012` | Tickets have **no Individual Staff Assignment**; any eligible staff member in an assigned department may act. |
| `BR-TKT-013` | Every confirmed operational Ticket is visible to authenticated campus users, including exclusive administrators. |

---

## 10. AI Matching & Analysis Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-AI-001` | AI uses **Images + Title + Description + Location** as primary inputs for duplicate matching. |
| `BR-AI-002` | AI duplicate matching compares exclusively against **Active Tickets**. |
| `BR-AI-003` | AI may use Category, timestamp proximity, and existing linked Reports as auxiliary signals. |
| `BR-AI-004` | `MATCHED` → recommend Existing Active Ticket(s) with similarity percentage. |
| `BR-AI-005` | `NO_MATCH` → prepare an unpublished `Ticket Candidate` / draft Ticket. |
| `BR-AI-006` | Every `Ticket Candidate` must pass Reviewer verification before becoming an operational Ticket. |
| `BR-AI-007` | AI must recommend a Problem Category (and optional alternative category). |
| `BR-AI-008` | AI must report Category confidence as a percentage (`0–100%`). |
| `BR-AI-009` | AI must return advisory factors and the computed result for Report Severity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`). |
| `BR-AI-010` | AI may recommend multiple Responsible Departments. |
| `BR-AI-011` | AI may optionally propose a rephrased Report Title (`ai_generated_title`) while preserving the Reporter's authored `title` (see [ADR 0008](decisions/0008-reporter-authored-report-title.md)). |
| `BR-AI-012` | AI must generate a Ticket Title and Ticket Summary. |
| `BR-AI-013` | Increasing Report count must **never** automatically increase Ticket Severity. |
| `BR-AI-014` | Attaching a Confirmed Report via `UC-REV-002` and changing Confirmed membership on a surviving existing Active Ticket via `UC-REV-009`, `UC-REV-010`, or `UC-REV-011` triggers AI Ticket Re-evaluation (`UC-AI-003`). |
| `BR-AI-015` | Ticket Re-evaluation output is strictly a recommendation; Reviewers must approve any change to final Ticket data. |
| `BR-AI-016` | AI must never confirm or reject a Report. |
| `BR-AI-017` | AI must never create a final operational Ticket autonomously. |
| `BR-AI-018` | AI must never resolve a Ticket autonomously. |
| `BR-AI-019` | AI must never delete a Report or hide a Report/Ticket from Reviewers. |
| `BR-AI-020` | On AI failure, the Report remains `PENDING_REVIEW` and Reviewers can complete triage manually. |

---

## 11. Ticket Status Transition Rules

Canonical states: `CONFIRMED`, `IN_PROGRESS`, `WAITING_INFORMATION`, `RESOLVED`. *(`RESOLVED` is the sole Final status. Merge and UC-REV-011 may delete empty Active Tickets.)*

| Rule ID | Transition / Rule |
| --- | --- |
| `BR-STA-001` | `CONFIRMED → IN_PROGRESS` by Responsible Department Staff. |
| `BR-STA-002` | `CONFIRMED → WAITING_INFORMATION` by active non-Admin assigned Department Staff who are not Confirmed Reporters of the Ticket. |
| `BR-STA-004` | `IN_PROGRESS → WAITING_INFORMATION` by active non-Admin assigned Department Staff who are not Confirmed Reporters of the Ticket. |
| `BR-STA-005` | `IN_PROGRESS → RESOLVED` (and `WAITING_INFORMATION → RESOLVED` via `BR-DEP-007`) by **System** automatically whenever all remaining Responsible Departments are complete. |
| `BR-STA-006` | `WAITING_INFORMATION → IN_PROGRESS` by Responsible Department Staff. |
| `BR-STA-009` | `RESOLVED` is the sole Final State of a Ticket (immutable; no reopen). |
| `BR-STA-011` | Every Ticket status transition must record Actor, Role/Department, and Timestamp. |

*(Retired Freeze 1 IDs: `BR-STA-003`, `BR-STA-007`, `BR-STA-008`, `BR-STA-010`, and `BR-DEP-008` applied to the removed `CANNOT_RESOLVE` state and are no longer in effect.)*

---

## 12. Multi-Department Completion Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-DEP-001` | Department completion is tracked independently per Responsible Department. |
| `BR-DEP-002` | All assigned Responsible Departments must complete before the Ticket auto-resolves. |
| `BR-DEP-003` | Once every Responsible Department completes, the Ticket transitions to `RESOLVED` immediately without waiting for Reviewer confirmation. |
| `BR-DEP-004` | Reviewers may add a new Department only while the Ticket is Active (before Final). |
| `BR-DEP-005` | When Departments are edited, any already-completed Department that remains assigned preserves its completed state. |
| `BR-DEP-006` | Adding a new Department before the Ticket is Final requires that new Department to complete before auto-resolution. |
| `BR-DEP-007` | Removing an incomplete Department so that all remaining assigned Departments are complete immediately triggers Auto-`RESOLVED`. |
| `BR-DEP-009` | Department Staff who are a Reporter of the Ticket must never perform operational actions on that Ticket. Direct operational workspace reads of such an assigned Ticket are denied. |
| `BR-DEP-010` | Any eligible staff member of a completed Responsible Department may undo that Department’s completion on an `IN_PROGRESS` or `WAITING_INFORMATION` Ticket. Undo clears completion fields, preserves Ticket status and private thread access, and requires a trimmed public reason of 1–2,000 Unicode code points without NUL. Undo has no time or count limit while eligible. It creates public activity and audit records and queues no email. On `RESOLVED` return `409 TICKET_IS_FINAL`. An incomplete assignment returns `409 NOT_COMPLETED`. |

> **Concurrency Serialization Note:** Under PostgreSQL `READ COMMITTED`, concurrent Department completions (`BR-DEP-003`), concurrent undo (`BR-DEP-010`), or concurrent Department completion + removal (`BR-DEP-007`) MUST serialize on the parent Ticket row (`SELECT ... FROM tickets WHERE id = $1 FOR UPDATE`) before evaluating Auto-`RESOLVED` so Tickets never stall in `IN_PROGRESS` and emit `AUTO_RESOLVED` at most once.

---

## 13. Additional Information Thread Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-THR-001` | The Additional Information Thread is **never public**. |
| `BR-THR-002` | The Reviewer role grants no thread permissions. Multi-role users can participate as Confirmed Reporters or assigned Department Staff when eligible. Confirmed Report ownership takes precedence when recording an author role. |
| `BR-THR-003` | Any active non-Admin `DEPARTMENT_STAFF` user belonging to a Responsible Department assigned to the Ticket can read and participate in the Thread (subject to Separation of Duties for `request-info`). |
| `BR-THR-004` | Every active Reporter who has a `CONFIRMED` Report linked to the Ticket can read and participate in the Thread. |
| `BR-THR-005` | Ineligible Reviewers, unrelated users, unassigned Department Staff, `ADMINISTRATOR`, and inactive users cannot read or post in the Thread (`403 THREAD_ACCESS_DENIED`). Requests without a valid session receive `401 UNAUTHENTICATED` on thread operations. The thread image GET returns `404 NOT_FOUND` for inaccessible images, including unauthenticated requests. |
| `BR-THR-006` | There is no General Public Comment discussion feature in MVP. |
| `BR-THR-007` | Opening and resuming append private session markers in their state transition transactions. |
| `BR-THR-008` | A private message contains text, one to five images, or both. PNG and JPEG images are limited to 5 MiB each and sanitized before storage. Unbound uploads expire after 24 hours. |
| `BR-THR-009` | Resolution immediately disables reads. Background retention deletes objects first, then deletes private rows and audits counts in one transaction. |

### Thread Lifecycle by Ticket Status
* **`WAITING_INFORMATION`:** Authorized participants can read the Thread (even when empty) and **post new messages**.
* **`IN_PROGRESS`:** Authorized participants can **read existing history (read-only)** only when the Thread already has messages; posting new messages is rejected (`409 THREAD_READ_ONLY`).
* **`CONFIRMED` and `RESOLVED`:** Thread is hidden/inactive and posting is forbidden (`409 THREAD_READ_ONLY`).

---

## 14. Public Feed, Report Detail & Pagination Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-PUB-001` | Campus Feed is readable by authenticated campus users. |
| `BR-PUB-002` | Default Public Feed displays **Active Tickets**. |
| `BR-PUB-003` | Default sort order is `confirmed_at DESC`. |
| `BR-PUB-004` | Search covers: Ticket ID, Title, Description, Location, Category, and Department. |
| `BR-PUB-005` | Filters cover: Status, Severity, Category, Department, Date range, Campus, and Location. |
| `BR-PUB-006` | Supported page sizes are `25`, `50`, and `100`. |
| `BR-PUB-007` | Desktop grid displays **5 Ticket Cards per row**. |
| `BR-PUB-008` | Public Ticket Detail shows each linked Report as a Thumbnail + AI-generated Report Title. |
| `BR-PUB-009` | Public Report Detail shows Reporter current Username, Description, Images, and Location. |
| `BR-PUB-010` | Additional Information Thread is excluded from all Campus Read endpoints and views. |

---

## 15. Affected User Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-AFF-001` | `Mark Affected` is allowed only on Active Tickets. |
| `BR-AFF-002` | Users must be authenticated to mark/unmark affected. |
| `BR-AFF-003` | Each user can mark affected at most once per Ticket. |
| `BR-AFF-004` | Users can unmark affected while the Ticket remains Active. |
| `BR-AFF-005` | Final Tickets preserve and display the historical Affected Count but reject new marks/unmarks. |
| `BR-AFF-006` | Affected-only users do not receive Major Event Emails unless they are also a Reporter of the Ticket. |
| `BR-AFF-007` | `Affected User Count` is tracked and displayed separately from Report/Reporter Count. |

---

## 16. Feedback Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-FBK-001` | Feedback is allowed **only** when Ticket status is `RESOLVED`. |
| `BR-FBK-002` | Only Reporters who have a `CONFIRMED` Report in the Ticket may submit one Feedback Set and view their own receipt. |
| `BR-FBK-003` | One Feedback Set per Reporter per Ticket. |
| `BR-FBK-004` | Submitted Feedback is immutable. Repeat submissions return `409 FEEDBACK_ALREADY_SUBMITTED`. |
| `BR-FBK-005` | Feedback requires one `SATISFIED` or `DISSATISFIED` verdict for each of speed, quality, communication, and overall. |
| `BR-FBK-006` | Dissatisfied operational dimensions require at least one dimension-specific reason. Satisfied dimensions have no reasons. Overall has no reason field. The shared comment is optional even for OTHER, trims to null when blank, and allows up to 2,000 Unicode characters without NUL. |
| `BR-FBK-007` | Per-dimension satisfaction rate is satisfied submissions divided by all submissions, multiplied by 100. Report the satisfied and dissatisfied counts and use null rates for empty samples. |
| `BR-FBK-008` | Headline satisfaction uses the overall dimension’s rate and satisfied count. |
| `BR-FBK-009` | Public Ticket Detail displays only feedback summary statistics. An eligible caller may read their own submission with no-store caching. Department and Admin Analytics expose anonymous reason counts. Individual feedback comments and reporter identities stay out of public and analytics responses, outbox payloads, and audit details. |

---

## 17. Notification Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-NOT-001` | MVP delivers notifications via Email. |
| `BR-NOT-002` | Emails are sent only for Major Events. |
| `BR-NOT-003` | Major Events include: `CONFIRMED_NEW_TICKET`, `CONFIRMED_EXISTING_TICKET`, `REPORT_REJECTED`, `WAITING_INFORMATION` (each `SESSION_OPENED` transition into waiting, including after a resume), `DEPARTMENT_ACTION`, `REPORT_REASSIGNED`, and `RESOLVED`. Follow-up thread posts do not queue email. |
| `BR-NOT-004` | Confirmation and rejection emails go only to the affected Report’s owner. Reassignment emails target the active owner of each moved Report. Delivery rechecks the individual Report’s destination and the owner’s activity and address. Progress updates and resolution go to distinct active Confirmed Reporters of the Ticket. Opening requests go to distinct active Confirmed Reporters. Before each opening, progress, or resolution delivery attempt, the recipient must still be active, linked through a Confirmed Report, and using the snapshotted address. |
| `BR-NOT-005` | Affected-only users do not receive Major Event Emails. |
| `BR-NOT-006` | The outbox captures a point-in-time snapshot in the triggering transaction. Rendering and transport run after commit. Thread-opening email and outbox data contain Ticket and opener metadata only. Keep private account fields, thread content, and outbox payloads out of public responses and public activities. |

---

## 18. Activity & Audit Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-AUD-001` | Every Ticket maintains a Public Activity Timeline. |
| `BR-AUD-002` | Additional Information Thread must remain strictly separate from Public Activity Timeline. |
| `BR-AUD-003` | Audit every Report save, submit, edit, cancel, confirm, and reject. `CORRECT_CONFIRMED` is retained for historical entries. |
| `BR-AUD-004` | Audit every AI recommendation run (including version and outdated/failure status). |
| `BR-AUD-005` | Audit every Reviewer final decision and override. Record assessed factors, score, level, and safety override. For confirmation against fresh AI, record suggested factors and the level, aggregate factor, and per-factor differences. |
| `BR-AUD-006` | Audit every Ticket status transition and Responsible Department change. |
| `BR-AUD-007` | Audit every Department completion confirmation and undo. |
| `BR-AUD-008` | Every audit entry must record Actor, Role/Department, and Timestamp. |
| `BR-AUD-009` | Audit records must be sufficient to prove Separation of Duties compliance. |

---

## 19. Analytics Rules

| Rule ID | Business Rule |
| --- | --- |
| `BR-ANL-001` | Ticket, Report, and Affected User metrics must be calculated and presented distinctly. |
| `BR-ANL-002` | `Review Time = Reviewer Final Decision Time - Report Submitted Time`. |
| `BR-ANL-003` | `Resolution Time = Ticket RESOLVED Time - Ticket Confirmed Time`. |
| `BR-ANL-004` | `Total Lead Time = Ticket RESOLVED Time - First Confirmed Report Submitted Time`. |
| `BR-ANL-005` | `Ticket Aging = Current Time - Ticket Confirmed Time` (Active Tickets only). |
| `BR-ANL-006` | MVP has no SLA enforcement or breach timers. |
| `BR-ANL-007` | `DEPARTMENT_STAFF` can view analytics scoped to their own Department. |
| `BR-ANL-008` | `ADMINISTRATOR` can view system-wide analytics and per-Department performance. |

---

## 20. Quick Reference Matrices (For AI Agents)

### 20.1 Role × Action Authorization Matrix

| Action | Public | Reporter | Reviewer | Dept Staff | Admin | Extra Guard |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| Read Campus Feed / Map / Ticket / Confirmed Report / Profile / Master Data / Campus Evidence | No | Yes | Yes | Yes | Yes | Public DTO only (`BR-AUTH-010`) |
| Set / Change own Username | No | Yes | Yes | Yes | Yes | Unique check (`BR-AUTH-006`) |
| Save/Edit/Submit/Cancel own Draft or Pending Report | No | Yes | — | — | No | Owner only; before Confirm/Reject |
| Duplicate own Rejected or Cancelled Report to Draft | No | Yes | — | — | No | Owner only (`BR-RPT-016`) |
| Review / Confirm / Reject Pending Report | No | No | Yes | No | No | **Not Reporter of Report** (`BR-ROLE-004`) + latest `version`; for `confirm-existing`, also **Not Reporter of Target Ticket** |
| Review Ticket AI Re-evaluation | No | No | Yes | No | No | **Active Ticket** + **Not a Confirmed Reporter of the Ticket** |
| Add / Remove Responsible Departments on Active Ticket | No | No | Yes | No | No | Active Ticket + **Not Reporter of Ticket** |
| Merge Two Active Tickets | No | No | Yes | No | No | Both Tickets Active + `source != target` + **Not Reporter of Source or Target Ticket** |
| Edit Active Ticket Metadata | No | No | Yes | No | No | Active Ticket + **Not a Confirmed Reporter of Ticket** (`BR-REV-015`) |
| Move Confirmed Report | No | No | Yes | No | No | Both Tickets Active, Source retains a Report, three-point Separation of Duties (BR-REV-016) |
| Preview or Split Confirmed Reports | No | No | Yes | No | No | Active Source, proper subset of Reports, Ticket-level Separation of Duties (BR-REV-017) |
| Detach and Reject Confirmed Report | No | No | Yes | No | No | Active Ticket, Report and Ticket Separation of Duties, and explicit confirmation to void the last Report’s Ticket |
| Start Work / Resume Work / Record Action / Confirm Dept Completion | No | No | No | Yes | No | Assigned Dept + **Not Reporter of Ticket** (`BR-ROLE-005`) |
| Undo Department Completion | No | No | No | Yes | No | Completed assigned Department, `IN_PROGRESS` or `WAITING_INFORMATION`, and caller is not a Confirmed Reporter (`BR-DEP-010`) |
| Request Additional Info (`WAITING_INFORMATION`) | No | No | No | Yes | No | Ticket in `CONFIRMED` or `IN_PROGRESS` only + Assigned Dept + **Not Reporter of Ticket** (each opening emails eligible Confirmed Reporters) |
| Read / Post in Additional Information Thread | No | Own Ticket | No | Assigned Dept | No | Active non-Admin participant (`BR-THR-002`..`005`); **post only in `WAITING_INFORMATION`**, read-only history in `IN_PROGRESS` when messages exist. Follow-up posts do not queue email or a status event |
| Mark / Unmark Affected | No | Yes | Yes* | Yes* | No | Active Ticket only; Admin excluded (`BR-ROLE-007`) |
| Submit Feedback | No | Own Ticket | — | — | No | `RESOLVED` Ticket + Reporter with Confirmed Report and no prior Feedback (`BR-FBK-001`..`004`) |
| View Department Analytics | No | No | No | Own Dept | Yes | Scoped to user's single Department |
| Administer user access, master data, analytics, and audit | No | No | No | No | Scoped | See the administrator permission matrix below. |

*\*Multi-role users acting in their authenticated campus user capacity (non-Admin) may toggle Mark Affected on Active Tickets.*

### 20.2 Field Visibility Matrix

| Data / Field | Authenticated Campus User | Authenticated Owner | Reviewer | Assigned Dept Staff | Admin |
| --- | :---: | :---: | :---: | :---: | :---: |
| `user.username` | Yes | Yes | Yes | Yes | Yes |
| `user.real_name`, `email`, `provider_subject_id`, `avatar_url` | **NEVER** | Own only | **NEVER** | **NEVER** | Admin user mgmt only |
| `DRAFT` / `CANCELLED` Report | **NEVER** | Own only | **NEVER** | **NEVER** | Audit metadata only |
| `PENDING_REVIEW` / `REJECTED` Report | **NEVER** | Own only | Yes | **NEVER** | Audit metadata only |
| `CONFIRMED` Report (description, EXIF-stripped images, location, username) | Yes | Yes | Yes | Yes | Yes |
| `Ticket Candidate` (unpublished) | **NEVER** | **NEVER** | Yes | **NEVER** | **NEVER** |
| Confirmed `Ticket` + Public Activity Timeline | Yes | Yes | Yes | Yes | Yes |
| `Additional Information Thread` messages | **NEVER** | Confirmed Reporters on Ticket | No | Yes | **NEVER** |

---

## 21. Open Specification Points (Tracked from Freeze 1)

These three points remain open for final sign-off before production launch (see [docs/status.md](status.md)):

1. Long-term retention policy for `REJECTED` Reports.
2. Media file deletion mechanics when `DRAFT`/`CANCELLED` Reports are purged at 30 days.
3. Responsive card grid column counts for tablet and mobile breakpoints (desktop is fixed at 5 cards/row per `BR-PUB-007`).

## Campus rules (ADR 0034 and ADR 0035)

| Rule | Requirement |
| --- | --- |
| BR-CAM-001 | Authenticated users can browse all campuses. Report creation requires Reporter. Non-Admin users can mark affected on Active Tickets in active campuses. |
| BR-CAM-002 | The home campus is a profile preference. Non-Admins with no home campus choose an active campus at first login. Home campus changes never alter ownership or operational scope. |
| BR-CAM-003 | Campus disablement prevents new Reports, Locations, and Departments. Pending reviews, Active Ticket resolution, and authenticated history remain available. |
| BR-CAM-004 | Locations, coordinates, Report target hints, Ticket membership, and department assignments must belong to the same campus. Target hints must point to Active Tickets when assigned. Confirmed Report and Ticket campuses are immutable. |
| BR-CAM-005 | A draft or pending Report may switch to an active campus. Clear the prior location and target hint. A pending edit must supply the new location, increment the version, outdate earlier AI runs, and trigger analysis in the new campus. |
| BR-CAM-006 | Match Active Tickets and nearest locations within the incident campus. AI receives that campus name and its active departments. Campus context grants no operational authority to AI. |
| BR-CAM-007 | Global analytics supports per-campus filters and comparisons while keeping Ticket, Report, and Affected User counts distinct. Campus Administrators see only their campus analytics and audit. |

| Administrative permission | Campus Administrator | Global Administrator |
| --- | --- | --- |
| Locations and departments | Own-campus administration | Authenticated master data only |
| Reporter, Reviewer, and Department Staff assignment | Own campus. At least one role must remain. Existing operational access in another campus locks edits until that campus unassigns it. | Automatic changes during administrator promotion or demotion |
| User discovery | Both views exclude Admin accounts and follow the configured OAuth email domain. The default list shows home-campus or operational associations. Search can discover active accounts across campuses. | All users |
| Analytics and audit | Own campus | All campuses |
| Campuses, categories, AI settings, account activation, administrator appointments | No | Yes |
