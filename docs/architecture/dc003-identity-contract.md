# DC-003 identity integration contract — local, awaiting acceptance

Source: Execution Blueprint v1.0, sections 3–8 and DC-003; Product Backlog DC-003. Owner B, reviewer A. This work starts from `cd92a77c1b232f84572f17ec4af2321e82554029` (DC-002, not yet accepted). One implementer/session: Arda. No code has been published; the user-authorized managed development configuration is applied as recorded below.

## API boundary

The DC-002 public deletion request/verification POST routes and token-protected receipt GET route are explicit exceptions to account JWT authentication. Their deletion-proof and anti-abuse handlers are not implemented here; they remain 404. No anonymous access to account data is added. The route matrix checks the actual `/api/v1` prefix and preserves these three contract exceptions.

Every `/api/v1` request passes the root identity hook, including subsequently registered domain routes and unmatched private paths. Health probes stay public. Use the `Authorization: Bearer <access-token>` header; cookie authentication and client owner IDs are not supported. The API validates ES256/RS256 signature against the project's JWKS, issuer, audience `authenticated`, expiry, subject UUID, session UUID and authenticated non-anonymous role. It then checks the managed account via `/auth/v1/user`, requires confirmed email, and checks active session state on every request. There is no successful-verification cache that extends revocation lifetime.

`GET /api/v1/identity/session` is the small identity/UI integration endpoint: 200 `{owner_id,session_id}`. Its explicit response schema omits email and tokens. It never creates a profile or substitutes for DC-007's `GET/PATCH /me`. Its local addition is a proposed integration decision for A review; DC-002's generated 35-route product contract is preserved.

Authentication failures use 401 `UNAUTHENTICATED`; configured provider outages/missing session-check RPC use 503 `PROVIDER_UNAVAILABLE`. All use the DC-002 error envelope. An absent provider configuration never enables development bypass. CORS uses exact allowlisted origins; disallowed browser origins receive 403, with no allow-origin grant. Empty origin configuration permits no browser origins. Trusted non-browser clients still need bearer verification. Private responses are `Cache-Control: no-store`.

Request/query ownership keys (`owner_id`, `ownerId`, `user_id`, `userId`, `account_id`, including nested forms) are rejected with 422 before schema coercion could erase them. Ownership comes only from `request.identity`. No authorization headers, cookies, passwords, query strings, provider messages or response payloads are logged: Fastify request logging remains disabled and errors are generic. Infrastructure must not separately log credentials or full URLs.

The pre-handler checks direct UUID IDs on tasks/lists/availability/schedule/plans/commands/jobs against verified owner and returns the same 404 for foreign and missing IDs, including URL-encoded UUIDs. `ownsResource()` uses fixed table names and parameterized owner/ID predicates. This is a boundary check, **not** a transaction lock or RLS guarantee. Subsequent domain implementations must scope every SELECT/INSERT/UPDATE/DELETE and nested foreign reference in their actual transaction. Collection endpoints, profile CRUD and action execution remain their assigned domain tickets; no placeholder success handlers are shipped.

## Managed provider configuration

Server: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `ALLOWED_ORIGINS`. Use a project's public/publishable (or legacy anon) key, never its secret/service-role key. API JWKS and RPC addresses are derived from the same trusted origin. `SUPABASE_JWKS_URL` from the foundation example is not an independent override. HTTPS is required outside loopback. Configure asymmetric signing keys for the JWT verifier.

Browser: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. Only these explicitly public settings enter the browser bundle. Vite reads the workspace-root `.env`; `/api` proxies to the loopback `API_PORT` in development. Production must serve `/api/v1` through the same-origin gateway or an explicitly reviewed equivalent.

An authorized Supabase administrator must review/apply `infra/supabase/dc003-session-check.sql` to the **Supabase database**, not the separate application database. It adds a no-argument, authenticated-only, security-definer function with an empty search path which returns whether the JWT's own session exists and is not past `not_after`. The helper has been applied to the authorized development project and its session/permission checks were verified. The integration design still awaits independent review. Other environments fail closed until it is installed.

Why: Supabase documents that sign-out removes session rows but a signed access JWT can remain usable until expiry. Checking JWT signature or `getUser` alone does not satisfy this ticket's immediate revoked-session rejection. See [Supabase sessions](https://supabase.com/docs/guides/auth/sessions), [JWT verification](https://supabase.com/docs/guides/auth/jwts), [getUser](https://supabase.com/docs/reference/javascript/auth-getuser).

Enable email/password signup and email confirmation. Configure the owner's password policy (UI currently requires 12 characters for new passwords). Allowlist the exact local/staging/production site URL and `/auth/recovery` redirect; do not use wildcard production redirects. Configure working recovery email delivery. No provider project, mailbox, payment or credentials are created by this local work.

## Client lifecycle

Use the pinned Supabase JS client for signUp, signInWithPassword, device-local signOut, resetPasswordForEmail and updateUser. PKCE is enabled. Only the temporary code verifier is shared through localStorage for email callbacks in another tab; access/refresh sessions remain in tab-scoped sessionStorage. This is readable by the SPA, so CSP/XSS protection remains a deployment requirement. Provider refresh and URL callback handling stay with the SDK. `PASSWORD_RECOVERY` selects the new-password form; updating the password signs out and asks for fresh sign-in. Missing provider configuration displays an honest unavailable state with disabled submission. No fake account or simulated login is available in the shipped UI.

`AccountSession` clears query **and mutation** caches, aborts requests, advances a generation counter and clears sensitive React state on account/token changes and sign-out. Both fetch completion and JSON parsing check the generation so old responses cannot populate a new account's UI. Future data query keys must include the verified account ID, and feature-local drafts/state must reset at the same boundary. Do not persist private query caches in localStorage. A 401 clears the account immediately; 503 does not silently authorize it. Sign-out locks out late SDK events; an explicit new sign-in unlocks it. The pinned SDK removes the device-local session before attempting server revocation. A failed request still clears this device’s state/storage and reports that server revocation was not confirmed. Other devices remain signed in. A server check also runs when the tab regains focus.

Recovery feedback does not disclose whether an email is registered. Provider errors never render their raw message. For recovery API usage see [Supabase password recovery](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail).

## Verification and remaining gates

The local route matrix covers 32 account-protected operations plus 3 public/receipt exceptions, not 35 authenticated operations. Browser observations on 8 November 2026 verified sign-in, registration and recovery mode navigation and the honest unconfigured-provider state. At viewport widths 390, 768 and 1440 the document did not overflow horizontally; screenshots are in `docs/evidence/dc003`. These observations do not verify real email delivery or managed-account authentication.

`npm run test:identity`: signed cryptographic tokens and a loopback **simulated** provider HTTP server; auth rejection for 32 protected DC-002 routes plus preservation of 3 public/receipt exceptions, revocation, expired/forged/wrong issuer/audience/role tokens, unconfirmed account, unavailable provider, origins, ownership injection and client cache/race clearing.

`npm run test:identity:db`: creates a randomly named loopback-only scratch PostgreSQL database, runs the real DC-001 migration runner with the unchanged DC-002 migrations and fixtures, then exercises owner predicates and production hooks through **test-only handlers**. Drops the scratch database on completion. It does not claim that domain CRUD endpoints exist or that simulated identities are registered Supabase accounts.

Managed-provider signup/confirmation, password sign-in, reload persistence, logout and rejection of the still-unexpired logged-out JWT were verified with a real account. The user completed recovery/new-password entry and reported signing in with the new password; the real API accepted the resulting account session. Cross-account product CRUD remains unverified until the domain routes and a second authorized real test account are available. Synthetic database/harness checks are not replacements for that acceptance gate. Full DC-003 is not Done; upstream DC-002 and reviewer A acceptance remain pending. No PR/Jira record is created under the user's local-only instruction.

The SDK event subscription starts before React mounts and retains recovery state for late subscribers. The shared event store also locks out late token events after logout, including when an account screen unmounts/remounts. An explicit new sign-in unlocks it. Local regression tests reproduce both races.

## Applied development setup — 8 November 2026

The user has now created the managed development project and authorized its setup. The session-check SQL described above has been applied there and its ownership/permission behavior was checked without an authenticated user: inactive without a session, no anon EXECUTE, authenticated EXECUTE allowed. Public settings and ES256 JWKS are available; local configuration and exact redirect URLs are connected. This supersedes earlier “not applied” provider-setup notes only. The real-account run is recorded in `docs/evidence/dc003/supabase-setup.json`, with user-controlled password steps identified separately from API/browser observations. This does not constitute independent reviewer acceptance or full domain CRUD acceptance.

Logout cleanup belongs to the pinned SDK: the UI must not clear session storage again after awaiting its network request, since a newer sign-in may already own that storage. Two regression checks cover late success/failure of the older logout. Successful session rechecks clear stale verification errors and ignore older check results. Recovery provider failures show a generic retry error rather than a false success.

## Final boundary audit

The API authenticates decoded paths and the resolved Fastify route. Encoded static segments such as /%61pi/v1 or /api/%761 cannot skip identity verification. Ownership checks include database-valid UUIDs without assuming an RFC version/variant, including a nil UUID fixture. Known task/list/goal/block reference fields are checked recursively in body and query data, including selected_task_id and replan_task_ids, before the handler; inherited JavaScript object keys are not treated as field/table names. Foreign and nonexistent references return the same 404. These boundary checks do not replace owner predicates and nested-reference checks inside the actual domain transaction.

The current acceptance registry audit finds the identity route but 0/35 product operations. See dc003-acceptance-dependency.md for the source dependency cycle. No acceptance threshold was waived and no missing domain handler was replaced with a passing placeholder.

## DC-036 native clients and deletion revocation

Native apps call the same API with `Authorization: Bearer <access token>` and no `Origin` header; the boundary already accepts that, and the per-request `planpal_session_active()` check applies unchanged. A 401 makes the app sign out and erase its local account data.

`SupabaseIdentity.revokeAllSessions(token)` (`SessionRevoker`) calls Supabase's `POST /auth/v1/logout?scope=global` with the deleting request's verified token. That removes every `auth.sessions` row of the account, so every other phone and browser is rejected on its next request even while its JWT is unexpired. Anything but 200/204 throws `IdentityError`; the account-deletion handler (owned by the deletion ticket) must stop rather than erase data with sessions still alive. The public email/token deletion path has no user token: it needs a server-side admin revocation and stays with that ticket.
