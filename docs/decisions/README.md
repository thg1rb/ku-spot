# Architecture Decision Records (ADRs)

Record significant architectural, protocol, security, and schema decisions here so future contributors and AI agents understand *why* choices were made and do not inadvertently reverse them.

> **Mandatory Conflict & Change Rule:** Whenever a confirmed decision conflicts with an existing requirement, business rule, contract, or current system behavior, you MUST both:
> 1. Update the affected canonical source-of-truth document(s) (`docs/brd.md`, `docs/business-rules.md`, `docs/use-cases.md`, `docs/data-model.md`, `docs/architecture.md`, `contracts/*`), **and**
> 2. Record or update the corresponding ADR in `docs/decisions/` and list it in the index below.

## Index

| ADR | Title | Status |
| --- | --- | --- |
| [0001-bootstrap.md](0001-bootstrap.md) | Bootstrap architecture and toolchains | Accepted |
| [0002-auth-provider-and-resolved-only-final-state.md](0002-auth-provider-and-resolved-only-final-state.md) | MVP Auth Provider (Google OAuth `@ku.th`) and `RESOLVED`-only final Ticket state | Accepted |
| [0003-identity-session-and-auth-provider.md](0003-identity-session-and-auth-provider.md) | Identity sessions and AuthProvider | Accepted |
| [0004-media-storage-and-exif-stripping.md](0004-media-storage-and-exif-stripping.md) | Media storage and EXIF stripping | Accepted |
| [0005-ai-triage-and-similarity.md](0005-ai-triage-and-similarity.md) | AI Triage, Ticket Embeddings, and Hybrid Similarity Matching | Accepted |
| [0006-web-api-integration.md](0006-web-api-integration.md) | Live Go API integration for Web | Accepted |
| [0007-reporter-lifecycle-access.md](0007-reporter-lifecycle-access.md) | Reporter lifecycle access | Accepted |
| [0008-reporter-authored-report-title.md](0008-reporter-authored-report-title.md) | Reporter-authored Report Title | Accepted |
| [0009-phase-6-map-and-evidence-access.md](0009-phase-6-map-and-evidence-access.md) | Phase 6 Map Limits and Evidence Access | Accepted |
| [0010-phase-7-feedback-and-email-outbox.md](0010-phase-7-feedback-and-email-outbox.md) | Phase 7 Feedback and Email Outbox | Accepted |
| [0011-email-templates-mailpit-and-expanded-notifications.md](0011-email-templates-mailpit-and-expanded-notifications.md) | Multipart email, Mailpit, and expanded events | Accepted |
| [0012-retire-confirmed-report-correction.md](0012-retire-confirmed-report-correction.md) | Retire Confirmed Report correction | Accepted |
| [0013-email-thread-initial-only-progress-updates-and-inline-evidence-images.md](0013-email-thread-initial-only-progress-updates-and-inline-evidence-images.md) | Opening-only thread emails, department progress, and inline evidence | Accepted |
| [0014-hide-self-reported-items-in-operational-queues.md](0014-hide-self-reported-items-in-operational-queues.md) | Hide self-reported items in operational queues | Accepted |
| [0015-binary-feedback-and-dissatisfaction-reasons.md](0015-binary-feedback-and-dissatisfaction-reasons.md) | Binary Feedback and Dissatisfaction Reasons | Accepted |
| [0016-immutable-feedback-submission.md](0016-immutable-feedback-submission.md) | Immutable Feedback Submission | Accepted |
| [0017-reviewer-ticket-merge.md](0017-reviewer-ticket-merge.md) | Reviewer Ticket Merge | Accepted |
| [0018-retire-report-location-detail-note-ui.md](0018-retire-report-location-detail-note-ui.md) | Retire the separate Report location note input | Accepted |
| [0019-schema-readiness.md](0019-schema-readiness.md) | Verify applied Goose migrations in API readiness | Accepted |
| [0020-private-thread-images-session-markers-and-resolved-purge.md](0020-private-thread-images-session-markers-and-resolved-purge.md) | Private thread images, sessions, and resolved purge | Accepted |
| [0021-reviewer-edit-active-ticket-metadata.md](0021-reviewer-edit-active-ticket-metadata.md) | Reviewer direct edit of Active Ticket metadata | Accepted |
| [0022-duplicate-final-report-to-draft.md](0022-duplicate-final-report-to-draft.md) | Duplicate final Report to Draft | Accepted |
| [0023-reviewer-move-and-batch-split-reports.md](0023-reviewer-move-and-batch-split-reports.md) | Reviewer Move and Batch Split Reports | Accepted |
| [0024-reviewer-detach-reject-and-void-active-ticket.md](0024-reviewer-detach-reject-and-void-active-ticket.md) | Reviewer Detach and Reject or Void Active Ticket | Accepted |
| [0025-department-work-filter-and-undo-completion.md](0025-department-work-filter-and-undo-completion.md) | Department Work Filter and Undo Completion | Accepted |
| [0026-code-quality-sonarqube-and-audit-pipeline.md](0026-code-quality-sonarqube-and-audit-pipeline.md) | Code Quality and SonarQube Audit Pipeline | Accepted. Wave 5 static checks enforced. |
| [0027-factor-based-severity-assessment.md](0027-factor-based-severity-assessment.md) | Factor-Based Severity Assessment | Accepted. |
| [0028-admin-ai-severity-policy-calibration.md](0028-admin-ai-severity-policy-calibration.md) | Admin AI Severity Policy Calibration and Optimization | Accepted. |
| [0029-admin-triage-llm-model-selector.md](0029-admin-triage-llm-model-selector.md) | Admin Triage LLM Model Selector (Allowlisted Gemini Models) | Accepted. |
| [0030-live-private-thread-sse.md](0030-live-private-thread-sse.md) | On-demand live private threads | Accepted. |
| [0031-department-only-additional-info-thread.md](0031-department-only-additional-info-thread.md) | Department-only thread requests and participant access | Accepted. |
| [0032-severity-factor-guide-policy.md](0032-severity-factor-guide-policy.md) | Replace Overall Severity Rubric with Per-Factor Scoring Guide in AI Policy | Accepted. |
| [0033-authenticated-campus-read-access.md](0033-authenticated-campus-read-access.md) | Authenticated campus read access | Accepted. |
| [0034-multi-campus-support.md](0034-multi-campus-support.md) | Multi-campus support | Accepted. Reviewer scoping and admin governance superseded by ADR 0035. |
| [0035-admin-governance-and-single-campus-reviewer.md](0035-admin-governance-and-single-campus-reviewer.md) | Admin governance and single-campus Reviewer | Accepted. |
| [0036-pre-production-migration-baseline.md](0036-pre-production-migration-baseline.md) | Pre-production migration baseline | Accepted. |

## Template

Create new ADRs as `docs/decisions/NNNN-short-kebab-title.md`:

```markdown
# NNNN: Short Title

- **Status:** Proposed | Accepted | Superseded by NNNN
- **Date:** YYYY-MM-DD

## Context
What problem or requirement forced a decision?

## Decision
What did we decide and what exact boundaries/contracts apply?

## Consequences
What trade-offs, constraints, or follow-up work result from this decision?
```
