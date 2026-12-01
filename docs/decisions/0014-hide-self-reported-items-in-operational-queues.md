# 0014: Hide self-reported items in operational queues

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Users with both reporting and operational roles previously saw their own records in queues and counters even though Separation of Duties barred operational actions.

## Decision

Filter operational lists in PostgreSQL before counting and pagination. Pending Report lists exclude Reports submitted by the caller. Reviewer and Department Ticket lists exclude Tickets where the caller has a linked Confirmed Report. Workspace counts apply the same criteria independently of list filters. Remove the reviewer queue's reviewability filter.

Exact Report and Ticket reads retain the self-report flag for guarded inspection. Department analytics cover the full workload. Existing mutation guards and private thread permissions continue to apply.

## Consequences

Workspace totals reflect caller eligibility while response schemas stay compatible. Advisory Ticket hints and affected-only records do not change eligibility. Old queue filter links load the caller's eligible list.
