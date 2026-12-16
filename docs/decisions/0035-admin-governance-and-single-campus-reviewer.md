# 0035: Admin governance and single-campus Reviewer

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

ADR 0034 introduced Campus Administrators and multi-campus Reviewer memberships. Global and Campus Administrators could both administer campus-owned resources, and a Reviewer could hold a department assignment in a different campus.

## Decision

- Global Administrators manage campuses, categories, AI configuration, administrator appointments, and account activation. They can discover all users and read university-wide analytics and audit with campus filters. They use authenticated master data and private user profile labels for department references.
- Campus Administrators manage locations, departments, and operational user assignments in their assigned campus. Their analytics and audit are campus-scoped. Their default user list includes non-Admin home-campus and operational associations. Search can discover active non-Admin accounts across campuses. Both views and role edits apply the configured OAuth email domain, including wildcard mode for loopback development.
- Global Admin promotion sets a single administrator role, clears operational roles and assignments, and requires an explicit UI confirmation when Reviewer or Department Staff will be removed. Demotion resets access to Reporter with no operational or admin assignment. Audit captures the full access state before and after. Self-demotion and self-suspension are forbidden, and at least one Global Admin must remain active.
- Campus Admin role edits can toggle Reporter and Reviewer and set or clear Department Staff through department assignment. At least one role must remain, and every assignment must belong to the actor's campus. An existing operational assignment in another campus locks every Campus Admin edit until that campus unassigns the user.
- Every Reviewer has exactly one campus. When Reviewer and Department Staff coexist, their campuses must match. PostgreSQL deferred checks and API validation enforce this rule. The Reviewer workspace shows the assigned campus and scopes operations to it. Report writes continue to require Reporter.

## Migration

Add a nullable reviewer campus foreign key on users. Prefer the legacy membership matching the user's department campus. If a Reviewer with a department has no matching legacy membership, align the Reviewer campus with the department. For Reviewers without departments use the earliest assignment, breaking ties with campus ID. Replace the deferred constraints and drop the legacy join table. Rollback recreates one legacy membership per Reviewer from the stored campus.

## Consequences

Cross-campus operational transfers require an unassignment before the destination campus can grant access. The migration discards extra legacy memberships and their assignment metadata. Rollback restores the old schema and the retained campus only. Home campus stays independent of operational access. Existing incident, privacy, AI decision-support, and Separation of Duties rules continue to apply.
