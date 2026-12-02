# 0006: Live Go API integration for Web

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The Phase 0–7 vertical slices use the Go API for identity, public reads, and operational workflows. A development-only browser store still provided a second set of accounts, data, rules, and AI responses for the same screens. A successful flow in that store could bypass the authorization, persistence, and error handling developers need to verify.

## Decision

- Use the typed `/api/v1/*` client for all Web workflows and `LiveSessionProvider` for session state in every environment. Retire `PrototypeStore`, IndexedDB persistence and its migrations, `mockAiService`, `seed.ts`, `DemoSimulationBar`, and `/login/select-account`.
- The Go API owns authorization, domain transitions, deduplication, persistence, media processing, and access to the AI Gateway. Client-side validation provides immediate form feedback. AI remains decision support, and an outage leaves reporting and manual review available. Public data uses the public endpoints and the existing participant checks govern private threads.
- Keep the static `LoginTicketPreview` carousel as a visual explanation on the login page. Its images and example labels have no role in operational data or authentication.

## Consequences

- Development exercises the same API-backed flows as production. Browser-only examples and locally created records are retired without migration into PostgreSQL.
- For local authentication, configure `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `AUTH_SESSION_SECRET` in `apps/api/.env`. Register `http://localhost:3000/api/v1/auth/callback` for the default local Web origin. With a loopback `APP_BASE_URL`, developers may set `GOOGLE_OAUTH_ALLOWED_DOMAIN=*` to use verified Google accounts outside `ku.th`. Set `BOOTSTRAP_ADMIN_EMAILS` before the administrator's first login. Start and migrate the stack with `make up` and `make migrate`, sign in at `/login`, then use `/admin/users` to grant roles to other users after their first sign-in. See [ADR 0003](0003-identity-session-and-auth-provider.md).
