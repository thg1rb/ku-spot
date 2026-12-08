# KU Spot code quality baseline

## Measurement environment

Collected on 2026-12-07 on `feature/code-quality-audit-pipeline` from
`ed7d1d7` with the local audit tooling changes applied. Docker 29.10.1
and Compose 5.8.1 ran Linux ARM64 containers on macOS. The scanner ran
as AMD64. Service tools were Node 24.22.3, Bun 1.4.5, Go 1.26.11, Python
3.14.7, uv 0.13.9, and golangci-lint 2.15.0. Go race coverage used a
disposable PostgreSQL 18.7 database, Goose migrations, and per-test
schemas. The AI suite used its provider fixtures.

## Baseline metrics

SonarQube Community Build 26.12.0.136340, task `221cc4e4-21fd-44e5-bc76-564c04ba2f97`.
Coverage tools use different executable-line and statement definitions.
Sonar project measures can include test diagnostics. The service rows count
indexed source files and use the scanner's line coverage denominators.

| Service | Native lines | Native branches | Native statements | Sonar source files | Sonar lines | Sonar source duplication |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| web | 86.96% (3,153/3,626) | 79.92% (3,447/4,313) | 84.99% (3,448/4,057) | 180 | 88.37% (4,082/4,619) | 0.65% |
| api | — | — | 83.73% (6,054/7,230) | 105 | 85.30% (7,622/8,936) | 0.00% |
| ai | 92.30% (1,307/1,416) | 79.46% (267/336) | — | 13 | 92.30% (1,307/1,416) | 8.23% |

Sonar project totals were 42,073 source lines, 85.2% combined coverage,
86.9% line coverage, 79.9% condition coverage, and
0.9% duplication (426 lines). The scanner
reported 6 bugs, 1 vulnerability, 11 code smells,
0 security hotspots, 4,703 cognitive complexity,
and 150 minutes of technical debt.
The SonarQube quality gate result was OK and is advisory.

| Advisory analyzer | Findings |
| --- | ---: |
| `web-eslint-audit` | 202 |
| `web-knip` | 81 |
| `api-golangci-audit` | 1,022 |
| `ai-ruff-audit` | 361 |
| `ai-pyright-audit` | 2 |

The advisory totals include test findings. Ruff reported 353 `S101`
test assertions. Go reported 789 `revive` findings, 105 `gocognit`,
25 `gosec`, and two `dupl` findings. Knip reported 62 unused export
findings, 18 unused type findings, and one unused file finding.

## Re-baseline (Before vs. After Waves 1–5)

Collected on 2026-12-08 with the same pinned toolchain and SonarQube
Community Build listed above. Both Wave 5 scans ran Go race coverage
against a disposable PostgreSQL 18.7 database with Goose migrations and
per-test schemas. The pre-promotion scan ran on synced `develop` at
`fa0f0eb` (SonarQube task
`0385a044-285b-42de-a9e3-116bee5327c1`). The post-promotion scan
ran with the PR 12 changes applied to that base (task
`d99360ce-6be8-4b35-a346-6213cb32839f`).

Service SonarQube coverage uses indexed source files. Project issue
totals can include test diagnostics. Go native coverage measures statements.
SonarQube reports no branch denominator for Go in either scan.

### SonarQube project

| Metric | Initial baseline | Post-Wave 5 |
| --- | ---: | ---: |
| Open issues | 18 | 0 |
| Bugs | 6 | 0 |
| Vulnerabilities | 1 | 0 |
| Code smells | 11 | 0 |
| Security hotspots | 0 | 0 |
| Cognitive complexity | 4,703 | 4,413 |
| Technical debt (minutes) | 150 | 0 |
| Source lines | 42,073 | 47,227 |
| Duplicated lines | 426 | 164 |
| Duplication | 0.9% | 0.3% |
| Combined coverage | 85.2% | 87.9% |
| Line coverage | 86.9% | 89.9% |
| Condition coverage | 79.9% | 81.2% |
| Advisory quality gate | OK | OK |

### SonarQube by service

| Service | Open issues | Bugs | Vulnerabilities | Code smells | Cognitive complexity | Source duplication | Line coverage | Branch coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| web | 13 → 0 | 2 → 0 | 0 → 0 | 10 → 0 | 1,743 → 1,735 | 0.65% → 0.41% | 88.37% (4,082/4,619) → 90.15% (4,520/5,014) | 79.92% (3,447/4,313) → 81.16% (3,506/4,320) |
| api | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 2,638 → 2,360 | 0.00% → 0.00% | 85.30% (7,622/8,936) → 88.95% (8,223/9,244) | — → — |
| ai | 5 → 0 | 4 → 0 | 1 → 0 | 0 → 0 | 322 → 318 | 8.23% → 1.37% | 92.30% (1,307/1,416) → 95.11% (1,420/1,493) | 79.46% (267/336) → 81.55% (274/336) |

### Native coverage

| Service | Line coverage | Branch coverage | Statement coverage |
| --- | ---: | ---: | ---: |
| web | 86.96% (3,153/3,626) → 89.21% (3,647/4,088) | 79.92% (3,447/4,313) → 81.16% (3,506/4,320) | 84.99% (3,448/4,057) → 87.20% (3,999/4,586) |
| api | — → — | — → — | 83.73% (6,054/7,230) → 86.78% (6,558/7,557) |
| ai | 92.30% (1,307/1,416) → 95.11% (1,420/1,493) | 79.46% (267/336) → 81.55% (274/336) | — → — |

### Local analyzers

| Analyzer | Initial findings | Synced develop findings | Post-Wave 5 findings |
| --- | ---: | ---: | ---: |
| `web-eslint-audit` | 202 | 0 | 0 |
| `web-knip` | 81 | 0 | 0 |
| `api-golangci-audit` | 1,022 | 0 | 0 |
| `ai-ruff-audit` | 361 | 0 | 0 |
| `ai-pyright-audit` | 2 | 0 | 0 |

The initial and synced-develop Ruff audits covered `src` and `tests`.
The initial count includes 353 pytest assertions. The current configuration
exempts `S101` in `tests/**`, and the post-promotion audit covers the full
AI service, including `evaluation/`. The full-scope pre-promotion probe
found four evaluation assertions. The demo now checks for missing results
explicitly.

The evidence in sections 1–4 describes the initial baseline.

## 1. Complexity and large files

| File | Evidence | Responsibility to isolate |
| --- | --- | --- |
| `apps/web/src/features/reviewer/screens/LiveReviewerMerge.tsx:391` | 1,038 physical lines, cognitive complexity 29, main component 602 effective lines | Slot hydration, freshness recovery, and composition |
| `apps/web/src/features/reviewer/screens/LiveReviewerReport.tsx:389` | 993 lines, complexity 22 in the workspace and 49 in the handler at line 546 | Decision mutations, target selection, and evidence rendering |
| `apps/web/src/features/reviewer/screens/LiveReviewerSplit.tsx:52` | 652 lines, complexity 36 | Preview, Report selection, and stale recovery |
| `apps/web/src/features/tickets/components/TicketPanels.tsx:166` | 778 lines, timeline 129 effective lines and feedback form 211 at line 360 | Timeline presentation and feedback submission |
| `apps/api/internal/bootstrap/bootstrap.go:342` | 704 lines, `gocognit` 19 for `reportAI.Analyze` | Gateway mapping and dependency wiring |
| `apps/api/internal/modules/review/application/service.go:273` | 649 lines, `gocognit` 79 for `confirm` | Input preparation, transactional operations, and outcome assembly |
| `apps/api/internal/modules/reports/application/service.go:262` | 603 lines, `gocognit` 92 for `save` | Draft, submit, edit, and cancellation orchestration |
| `apps/ai/src/ku_spot_ai/api/schemas.py:66` | 1,136 lines, Ruff `C901` 12 for embedding validation | Reused validation and per-flow Pydantic models |
| `apps/ai/src/ku_spot_ai/application/triage_service.py:1` | 722 lines | Provider orchestration, normalization, and result shaping |

Web function measures use `sonarjs/cognitive-complexity` and
`max-lines-per-function`. Effective line counts omit blank lines and comments.

## 2. Duplication and dead code

- Go `dupl` reports one cloned pair at
  `apps/api/internal/modules/masterdata/adapters/outbound/postgres/repository.go:49`
  and `:85`. Compare filters and sorting before sharing the query shape.
- Merge and Split coordinate asynchronous previews and freshness recovery in
  `apps/web/src/features/reviewer/screens/LiveReviewerMerge.tsx:506` and
  `apps/web/src/features/reviewer/screens/LiveReviewerSplit.tsx:83`.
  Their command validation and side effects remain workflow-specific.
- Knip flags the barrel at `apps/web/src/features/tickets/index.ts:1`.
  Verify its references before deletion. Knip excludes three dependencies
  used by stylesheet imports in `apps/web/src/app/globals.css:1`.

## 3. Test coverage and effectiveness

Native coverage by layer uses line coverage for Web and AI and statement
coverage for Go. Layer percentages are weighted by covered and total counts.

| Service | Layer | Native coverage |
| --- | --- | ---: |
| web | `app` | 22.00% (11/50) |
| web | `components` | 81.34% (340/418) |
| web | `features` | 87.94% (2,509/2,853) |
| web | `hooks` | 88.24% (15/17) |
| web | `instrumentation.ts` | 0.00% (0/3) |
| web | `lib` | 97.54% (278/285) |
| api | `adapters` | 88.22% (1,948/2,208) |
| api | `application` | 85.70% (2,571/3,000) |
| api | `cmd/server` | 0.00% (0/24) |
| api | `domain` | 92.21% (521/565) |
| api | `internal/adapters` | 76.19% (400/525) |
| api | `internal/bootstrap` | 37.57% (142/378) |
| api | `internal/config` | 91.61% (131/143) |
| api | `internal/platform` | 87.90% (218/248) |
| api | `migrations/versions.go` | 94.74% (18/19) |
| api | `templates` | 87.50% (105/120) |
| ai | `api` | 96.58% (593/614) |
| ai | `application` | 96.75% (238/246) |
| ai | `configuration and startup` | 76.41% (149/195) |
| ai | `prompts` | 100.00% (81/81) |
| ai | `providers` | 87.66% (135/154) |
| ai | `scoring` | 88.10% (111/126) |

Focus coverage follow-ups on these executable paths.

- `apps/web/src/features/auth/components/LoginTicketPreview.tsx` — 34.33% (23/67), independently exercise preview states.
- `apps/api/internal/bootstrap/bootstrap.go` — 45.95% (142/309), exercise gateway and startup errors.
- `apps/api/internal/modules/reports/application/service.go` — 86.08% (235/273), exercise lookup and cancellation errors.
- `apps/ai/src/ku_spot_ai/config.py` — 50.77% (33/65), exercise invalid and absent configuration.

Cross-check against the [mandatory domain matrix](testing.md#3-mandatory-domain-invariant-test-matrix).

| Matrix area | Existing assertions and follow-up |
| --- | --- |
| Auth, roles, department membership | `apps/api/internal/bootstrap/identity_integration_test.go:101` and `:271` exercise provider substitution and role/department constraints. Verify production and loopback cookie settings separately. |
| Separation of Duties and Report version | `apps/api/internal/bootstrap/review_integration_test.go:86` exercises reviewer authorization, two-level SoD, and stale versions. Preserve them when splitting confirmation. |
| Media, duplication, and retention | `apps/api/internal/bootstrap/media_integration_test.go:133` exercises attachment access and image sanitization. Report tests exercise duplication, expiry, and rollback. Compare deletion failure coverage when changing cleanup. |
| Ticket state and multi-department resolution | `apps/api/internal/bootstrap/review_metadata_integration_test.go`, `department_public_integration_test.go:84`, and `phase7_integration_test.go:80` cover metadata, transitions, and operational routes. Preserve the concurrent completion and single auto-resolution event assertions. |
| AI isolation, freshness, and fallback | `apps/api/internal/bootstrap/review_integration_test.go:1126` covers revision invalidation and stale application. The AI route tests cover validation and provider errors. Gateway cancellation and fallback persistence warrant focused failure-path tests. |
| Privacy, affected, feedback, and email | `apps/api/internal/bootstrap/phase7_integration_test.go:80` exercises private thread and interaction boundaries. Email evidence and Report tests cover delivery and retention. Keep privacy assertions at the HTTP response boundary. |

## 4. Security, performance, and architecture

- The Go architecture test passed across domain and inbound HTTP packages.
- Go `bodyclose` points to test responses at
  `apps/api/internal/platform/http/limits_test.go:74` and `:121`.
  `contextcheck` flags Report triage dispatch at
  `apps/api/internal/modules/reports/application/service.go:388`, where
  background execution uses the service lifetime. Verify cancellation and
  persisted fallback before changing ownership.
- Go `G101` at `apps/api/internal/adapters/auth/google.go:40` points to
  endpoint configuration. The secret comes from settings. `G124` at
  `apps/api/internal/modules/identity/adapters/inbound/http/cookies.go:52`
  flags a cookie with HttpOnly and SameSite Lax whose Secure flag comes
  from configuration. Ruff `S104` at
  `apps/ai/src/ku_spot_ai/main.py:49` flags the container listener. Core
  Compose publishes it on loopback.
- `apps/api/internal/modules/tickets/adapters/outbound/postgres/read.go:110`
  batches department lookups and `:284` batches Report images. These public
  read loops avoid per-item queries. Measure the review and report mutation
  transaction duration before changing its scope or lock ordering.
- Merge reads slots concurrently at
  `apps/web/src/features/reviewer/screens/LiveReviewerMerge.tsx:459` and
  revalidates at `:506`. Split cancels an outstanding preview on unmount
  at `apps/web/src/features/reviewer/screens/LiveReviewerSplit.tsx:83`.
  Measure fetch and render counts under stale recovery before changing effects.

| Service | Highest file cognitive complexity | Highest file duplication density | Most uncovered lines |
| --- | --- | --- | --- |
| web | `apps/web/src/features/reviewer/screens/LiveReviewerMerge.tsx` (130) | `apps/web/src/features/auth/data/loginPreviewMocks.ts` (93) | `apps/web/src/features/auth/components/LoginTicketPreview.tsx` (47) |
| api | `apps/api/internal/modules/reports/application/service.go` (122) | — | `apps/api/internal/bootstrap/bootstrap.go` (293) |
| ai | `apps/ai/src/ku_spot_ai/application/triage_service.py` (101) | `apps/ai/src/ku_spot_ai/api/schemas.py` (23.9) | `apps/ai/src/ku_spot_ai/config.py` (32) |

Sonar `python:S8392` is the same bind-address finding as Ruff `S104`.
The loopback host mapping and internal container listener serve different
interfaces. Sonar `typescript:S3923` at
`apps/web/src/features/reviewer/screens/LiveReviewerMerge.tsx:485`
identifies a redundant condition with equivalent branches. The inspected
findings provide no confirmed production P0 item in this baseline.

## 5. Prioritized backlog and ratchet

| Priority and PR | Acceptance target | Regression risk | Status |
| --- | --- | --- | --- |
| P1 · Merge workflow | `LiveReviewerMerge.tsx:391`, complexity 29 → ≤15 per extracted unit and main component 602 → ≤100 effective lines | Stale preview, slot revalidation, and auto-resolution warnings | Complete |
| P1 · Report decision | `LiveReviewerReport.tsx:389` and `:546`, complexity 22 and 49 → ≤15 per extracted unit | Optimistic locking, self-report exclusion, and reviewer field validation | Complete |
| P1 · Split workflow | `LiveReviewerSplit.tsx:52`, complexity 36 → ≤15 per extracted unit | Preview cancellation, membership, and stale evidence | Complete |
| P1 · Ticket panels | `TicketPanels.tsx:166` and `:360`, 129 and 211 → ≤100 effective lines per component | Immutable feedback and public timeline ordering | Complete |
| P1 · Review confirmation | `review/application/service.go:273`, `gocognit` 79 → ≤15 per extracted unit | Lock order, transaction rollback, and SoD | Complete |
| P1 · Report mutations | `reports/application/service.go:262`, `gocognit` 92 → ≤15 per extracted unit | Versioning, attachment ownership, and AI enqueue timing | Complete |
| P1 · Gateway mapping | `bootstrap/bootstrap.go:342`, complexity 19 → ≤15, with fallback mapping tested independently | Initialization and request mapping | Complete |
| P1 · AI validation | `api/schemas.py:66` and `application/triage_service.py`, complexity 12 → ≤10 for embedding validation, then isolate provider orchestration | Exact contract fixtures, error mapping, and severity invariants | Complete |
| P2 · Masterdata duplication | PostgreSQL repository lines 49 and 85, `dupl` count 2 → 0 | Sorting, filters, and projection | Complete |
| P2 · Failure-path coverage | Add PostgreSQL cancellation and lookup-failure assertions. Resolve both `bodyclose` diagnostics in the HTTP tests and verify the background cancellation path. | Preserve legitimate async service ownership | Both `bodyclose` findings cleared. Continue targeted failure-path coverage. |
| P2 · Dead code and typing | Verify the unused ticket barrel and reduce the two `reportArgumentType` diagnostics to zero at `apps/ai/src/ku_spot_ai/main.py:21` and `apps/ai/tests/test_triage_api.py:433`. | Preserve convention-based imports, CSS tooling, and API validation | Complete |
| P3 · New-code gate | After two reproducible baselines, trial ≥80% new-code coverage, ≤3% new-code duplication, and zero new confirmed security or architecture violations. Propose a required check after four weeks of stable advisory operation. | Use a separate reviewed CI change. Keep legacy debt advisory. | Follow-up. SonarQube remains advisory. |

P0 is reserved for confirmed production bugs, security defects, resource
leaks, and architecture violations. Review analyzer evidence before promoting
a finding to P0.
