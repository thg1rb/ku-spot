# 0014: Hide self-reported items in operational queues

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Users with both reporting and operational roles previously saw their own records in queues and counters even though Separation of Duties barred operational actions.

## Decision

Filter operational lists in PostgreSQL before counting and pagination. Pending Report lists exclude Reports submitted by the caller. Reviewer and Department Ticket lists exclude Tickets where the caller has a linked Confirmed Report. Workspace counts apply the same criteria independently of list filters. Remove the reviewer queue's reviewability filter.

Exact Report and Ticket workspace reads of self-reported records return `403 SEPARATION_OF_DUTIES_VIOLATION` without operational data. Existing mutation guards still apply. Reporters retain their own Report reads through `/my-reports` and `GET /api/v1/reports/:id`, along with public Ticket detail, eligible private thread participation, and feedback. Department analytics cover the full workload.

## Consequences

Workspace totals reflect caller eligibility while response schemas stay compatible. Advisory Ticket hints and affected-only records do not change Report review eligibility. A denied hint is shown as an informational notice while the Reviewer retains the other decision options. Old queue filter links load the caller's eligible list.
