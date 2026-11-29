# 0003 — Identity sessions and AuthProvider

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

KU Spot requires verified university accounts and immediate revocation when an administrator deactivates a user. The Web app and Go API share a browser origin through the Next.js proxy.

## Decision

- Identity consumes an `AuthProvider` port and stores the provider identifier and subject as the external account key. The Google adapter exchanges the authorization code and verifies the ID token signature, issuer, audience, lifetime, nonce, and campus claims. By default (and on all non-loopback deployments), only verified `@ku.th` email addresses with the `ku.th` hosted domain are eligible. For local testing on loopback `APP_BASE_URL` hosts only, `GOOGLE_OAUTH_ALLOWED_DOMAIN=*` may be set to accept any verified Google account (omitting the `hd` authorization parameter and logging a startup warning). A configured email allowlist can bootstrap an exclusive administrator on first login.
- An HTTP-only, SameSite=Lax cookie holds signed OAuth state, verifier, nonce, local return path, and a ten-minute expiry. The authorization redirect uses S256 PKCE. The callback clears the state cookie and validates the state and return path before using them.
- The HTTP-only, SameSite=Lax `ku_spot_session` cookie carries a signed opaque random token. HTTPS deployments use Secure cookies. PostgreSQL stores its SHA-256 digest, expiry, and revocation timestamp. Sessions expire after seven days. Every authenticated request loads current roles and account status. Logout revokes the presented session and deactivation revokes all sessions for that account. Cookie-authenticated writes verify the public app origin from `Origin` or a same-origin `Referer` and reject conflicting Fetch Metadata.
- One database transaction persists account access changes, revokes sessions, and inserts the audit entry. Admin writes serialize before rechecking the caller and counting active admins. Durably storing the role history and session state makes the same controls work across API instances.

## Consequences

- Configure the same strong signing secret on all API instances. A configured secret needs at least 32 characters after trimming. Rotating it invalidates existing cookies. Google sign-in stays disabled when either OAuth credential is empty, and service probes still work.
- Register the public Web callback as the OAuth redirect URI. For local development use `http://localhost:3000/api/v1/auth/callback`. Fill in `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `AUTH_SESSION_SECRET` in `apps/api/.env`. `GOOGLE_OAUTH_ALLOWED_DOMAIN` defaults to `ku.th`; setting it to `*` is permitted only for loopback `APP_BASE_URL` hosts (`localhost`, `127.0.0.1`, `[::1]`) during local testing (including consumer `@gmail.com` accounts without an `hd` claim) and emits a startup warning, while non-loopback hosts fail fast at startup. Set `BOOTSTRAP_ADMIN_EMAILS` before the first login for any account that should start as an administrator. Start the stack with `make up`, run `make migrate`, and open `http://localhost:3000/login`.
