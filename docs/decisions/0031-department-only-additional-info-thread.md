# ADR 0031 — Department-only additional information requests

## Context

Additional information helps the departments responsible for a Ticket coordinate with the people who reported it. The shared Reviewer role previously granted campus-wide access to those private conversations.

## Decision

Active non-Admin assigned Department Staff can open a thread from `CONFIRMED` or `IN_PROGRESS`. An assigned staff member with a Confirmed Report on the Ticket is blocked from opening it by Separation of Duties.

Active non-Admin assigned staff and Confirmed Reporters can read, post, stream updates, and access images under the existing status and attachment rules. Confirmed ownership takes precedence when recording an author role. The Reviewer workspace shows status and public activity without thread controls. Opening still emails distinct active Confirmed Reporters.

## Migration and rollout

Stop old API instances before applying the Goose migration. The migration expires and unbinds Reviewer attachments before deleting Reviewer-authored messages. The existing retention worker deletes the expired objects and rows when the updated API runs. The migration preserves audit records, public activities, and email history.

Apply the migration before starting the new API and Web builds. Down restores the previous author-role constraint. Deleted Reviewer messages and their attachment bindings cannot be recovered through a schema rollback.
