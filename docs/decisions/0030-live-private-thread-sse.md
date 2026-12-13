# 0030 — On-demand live private threads

- **Status:** Accepted

## Decision

Use SSE for one-way private thread updates while viewers are in `WAITING_INFORMATION`. Existing REST routes retain message and image writes, origin checks, and transactional binding. SSE avoids a bidirectional WebSocket protocol and replaces recurring polling during healthy connections. The web client falls back to polling while visible and periodically retries streaming.

The single-instance API uses an in-memory broker with rooms created on first subscription and removed after the last subscriber leaves. The broker carries wake-ups after successful commits. The stream reads authorized, ordered data from PostgreSQL, so broker notification order does not determine message order. A future PostgreSQL LISTEN/NOTIFY adapter can implement the same port for multi-instance fan-out. No schema or dependency changes are required.

Each stream uses the existing private thread permissions and message projection. Ticket mutations trigger immediate eligibility checks, and fresh session and access checks run at least every 60 seconds during healthy connections. Each user can hold five streams. A full subscriber queue closes that subscriber so it can reconnect and catch up. Streams write heartbeats every 25 seconds and expire after ten minutes. The Node.js proxy passes chunks through and binds upstream cancellation to the browser request. The Go API retains its ordinary response deadlines and applies a separate socket write deadline to streaming chunks.
