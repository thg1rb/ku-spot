# 0034: Multi-campus support

- **Status:** Accepted
- **Date:** 2026-12-15

## Context

KU Spot originally restricted physical issue reporting to Bangkhen. KU needs a single reporting platform for Bangkhen, Kamphaeng Saen, Sriracha, and Chalermphrakiat Sakon Nakhon Province. Campus reads still require an active KU account under ADR 0033.

## Decision

[ADR 0035](0035-admin-governance-and-single-campus-reviewer.md) supersedes this decision’s Reviewer campus assignments and administrator governance.

- Store campus identity, map center, reporting bounds, zoom, and activation in a global campus registry. Backfill existing operational records and reviewer assignments to Bangkhen. Keep profile campus nullable and independent from permissions.
- Add an exclusive Campus Administrator role for one campus. Assign Reviewers to one or more campuses. Department Staff scope follows their department. Both administrator roles are non-operational.
- Campus users can browse across campuses and report or mark affected in an active campus. Reports, Tickets, preset locations, and departments have an explicit campus. Same-campus checks cover target hints, ticket membership, merge, move, split, and assignments.
- Draft and pending Reports can switch to an active campus. Pending edits require a new valid location and invalidate earlier recommendations. Confirmed Report and Ticket campuses are immutable.
- Keep categories, AI settings, and record numbering university-wide. Scope matching, nearest locations, and department recommendations to the incident campus. Include campus context in AI requests and major-event messages.
- Soft-disable stops new work in the campus. Existing review and resolution can continue and history stays readable. Global Administrators may filter administration and metrics by campus. Campus Administrators see their campus's metrics and audit entries.

## Consequences

The profile campus sets UI defaults. An active profile campus is required for the initial workspace selection, with administrator accounts exempt. Campus bounds affect report and location validation. Bangkhen retains its existing reporting bounds. The seeded centers use [KU campus geography](https://greencampus.ku.ac.th/si23_1-5/). Kamphaeng Saen and Sriracha use reporting envelopes derived from their [Kamphaeng Saen map](https://www.openstreetmap.org/way/259034448) and [Sriracha map](https://www.openstreetmap.org/way/1408248543). Sakon Nakhon uses a provisional envelope centered on KU’s published reference point. Confirm its reporting perimeter before production rollout.
