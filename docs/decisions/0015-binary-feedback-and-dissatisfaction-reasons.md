# 0015: Binary Feedback and Dissatisfaction Reasons

- **Status:** Accepted. [ADR 0016](0016-immutable-feedback-submission.md) makes submitted feedback immutable.
- **Date:** 2026-12-02

## Context

Four star scores made feedback harder to interpret and weighted overall satisfaction twice.

## Decision

Use four binary verdicts. A dissatisfied operational verdict requires at least one reason from its dimension’s taxonomy. Overall has no reason field and all comments are optional. Headline CSAT is the percentage of feedback sets whose overall verdict is satisfied. Store verdicts as booleans and store unique dimension/reason pairs in a child table. Analytics exposes anonymous counts by reason. Public detail shows summary statistics and lets an eligible signed-in author read their own submission with no-store caching.

## Consequences

Convert legacy scores of 4–5 to satisfied and 1–3 to dissatisfied. Backfill OTHER for each converted dissatisfied operational verdict. Rolling back maps verdicts to 5 or 1 and drops reason selections. Deploy the migration with the matching API and web versions.
