# 0021 Duplicate final Report to Draft

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

`UC-RPT-006` and `BR-RPT-016` let Reporters reuse content from final Reports. The copy needs its own lifecycle and images because retention can purge a cancelled source and its media. A preset campus location can also be disabled between the original submission and duplication.

## Decision

- Allow an active `REPORTER` to duplicate their own `REJECTED` or `CANCELLED` Report. Administrators are excluded. Check ownership before status. Return `404 NOT_FOUND` for both missing and non-owned sources, matching `CanViewReport` and `Report.Guard` for private Report access.
- Lock the source row with `SELECT ... FOR UPDATE` while creating the Draft. `PurgeExpiredReports` uses `FOR UPDATE SKIP LOCKED` on the same rows, so retention skips a source that is being copied.
- Deep-copy EXIF-stripped image bytes to fresh `reports/YYYY/MM/<uuid>.<ext>` keys and bind new image rows to the Draft with `expires_at = NULL` and `exif_stripped = true`. If the transaction rolls back, use `DeleteObjects` to clean up the newly allocated storage keys.
- Clear an inactive preset `locationId` to `null` on the Draft and preserve `locationName`, `detailNote`, `lat`, and `lng`. The Reporter can save or submit with the copied pin without selecting the location again.
- Record `DUPLICATE_DRAFT` on the new Draft with `sourceReportId`, `sourceStatus`, and `clonedImageCount`. Keep the source Report and its images immutable during duplication.

## Consequences

The Draft's 30-day retention starts at its own creation time (`BR-RET-001`). A cancelled source keeps its own 30-day retention clock (`BR-RET-002`). Either record can be purged independently. Each copy consumes separate object storage, and storage copy or database failures prevent Draft creation.
