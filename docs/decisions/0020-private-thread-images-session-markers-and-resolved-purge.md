# 0020 Private thread images, sessions, and resolved purge

- **Status:** Accepted
- **Date:** 2026-12-03

## Decision

Requesting information opens the private thread with a system marker. Resuming work adds a closing marker in the same transaction. Participants can post text and up to five private, EXIF-free PNG or JPEG images per message. Opening emails contain ticket and opener metadata only.

Resolution immediately closes access. A post-commit worker and periodic sweep delete storage objects before atomically deleting private rows and recording counts. An object deletion failure leaves the rows available for retry. Unbound uploads expire after 24 hours.

## Rollout

Pause old API writers and email workers before applying the Goose migration, then start the new API and Web builds. The migration permanently removes legacy excerpts. Before downgrading, stop thread writes and clean up thread attachment objects and their database rows. Downgrading removes markers and image-only messages.
