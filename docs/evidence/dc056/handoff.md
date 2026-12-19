# DC-056 — Verified subscription entitlements

Owner: B. Reviewer: A. Specification: Plan-Pal-Execution-Blueprint-2.md, DC-056 (dependencies DC-003, DC-045, DC-055).

```text
Ticket and specification version: DC-056, Execution Blueprint 2
Single final outcome: Paid access reflects authoritative store state across account devices.
Repository, base commit and branch: Project-SENG/plan_Pal_APP, base origin/main 008d831, branch arda-dc-056 (PR #77; review fixes and renumbering pushed, head after 25b293d)
Upstream versions: DC-002 contract (additive: 3 operations, 3 schemas), DC-040 erasure (two tables added to the classification map), DC-045 admission, DC-046 owner move (two tables added), DC-048 quotas (unchanged), DC-055 offer plan (read only; its product ids are still null)
Changed paths and migrations: git diff 008d831..HEAD --stat; migrations db/migrations/010_dc056_entitlements.sql and 011_dc056_entitlement_on_hold.sql
```

## What was built

* **Tables** (migration 010): `store_account_bindings` (one random UUID per account), `store_subscriptions` (one row per store subscription, bound to one owner, never re-assigned), `store_events` (dedup and ordering ledger). No receipt body, purchase token, signed payload or key is stored anywhere: only store ids, labels, states, times and a SHA-256 of the signed body. A test searches every new table for the proof, its signature, the signing secret and the raw notification body and finds none.
* **Lifecycle** (`apps/api/src/modules/entitlements/lifecycle.ts`): seven explicit states `pending, active, grace, canceled, refunded, on_hold, expired` (`on_hold` added by migration 011, see Review fixes); explicit Apple and Google notification maps; access needs both a granting state and an end time in the future by the **database clock**, so expiry returns an account to Free even when no expiry message arrives. Unknown notification types change nothing.
* **Service** (`service.ts`): `verifyPurchase`, `restore`, `handleNotification`, `applyEvent`, `reconcile`, `purgeUnboundEvents`, `allows` (the gate other modules call) and `ownerHasCapability` (same SQL, for code that already holds a client).
  * Account binding: the purchase must carry the calling account's binding token. No token, someone else's token, or a subscription already bound to another account give the same generic `422`, so nothing about other accounts leaks.
  * Order: the store's own event time decides; ties break on event id; an older event is recorded `stale` and changes nothing; an observation more than 15 minutes in the future is refused.
  * Dedup: `(platform, event_id)` primary key.
  * Notices that arrive before the purchase is bound are kept and replayed in store-time order after a verified proof binds it.
  * Reconciliation re-reads the store for untouched subscriptions and applies the reading as an ordered observation.
* **Adapter boundary** (`adapter.ts`): `StoreAdapter` with `verifyProof`, `verifyNotification`, `fetchSubscription`. A forged input returns `null` (answered 422 or 401); an unreachable store throws and is answered 503.
* **Test double** (`test-adapter.ts`): `TestStoreAdapter`, HMAC-SHA256 signed JSON proofs and notifications plus an in-memory "store". Used by every test. The API and reconcile job refuse to start it unless `PLANPAL_ENV` is `local` or `test` (see Review fixes).
* **Routes**: `GET /api/v1/entitlements`, `POST /api/v1/entitlements/verify`, `POST /api/v1/entitlements/restore` (contract operations `getEntitlements`, `verifyPurchase`, `restorePurchases`; `docs/architecture/api.yaml`, schemas, fixtures, endpoint inventory regenerated with `npm run contracts:build`), and the server-to-server `POST /webhooks/store/{platform}` (outside `/api/v1` and the sign-in boundary; raw body so the signature covers the exact bytes). The webhook is **not** in `api.yaml` because it is not part of the client contract. No route accepts a tier, capability or expiry from the client: extra fields are `422`.
* **Gates** (the DC-048 hook): command preview, voice and classification admission now allow an owner who is on the old funded-test allow-list **or** whose verified subscription grants the capability (`entitlements/gate.ts`). The allow-lists were not removed and DC-048's reservation, quota and metering code was not touched. With `ENTITLEMENTS_ENABLED=true` the three allow-lists may be empty; with it off, behavior is exactly as before.
* **Restore and deletion guidance**: `restore` re-verifies up to 10 proofs and binds those that belong to the account. `GET /entitlements` returns a `deletion_notice` while a paid, pending or grace subscription exists: deleting the account does not cancel the store subscription, cancel in the store first, a purchase cannot be moved to another account. The DC-002 deletion request contract was not changed; the screens that show the notice belong to DC-057.
* **Erasure and owner move**: both owner-keyed tables cascade from `user_profiles`; they are in the DC-040 classification test (`erase`) and the DC-046 owner-move list. `store_events` has no owner column and is classified `retain` with a frozen column list.
* **Reconcile job**: `npm run jobs:entitlements:reconcile` (`apps/api/src/jobs/entitlement-reconcile.ts`).
* **Config**: `ENTITLEMENTS_ENABLED`, `STORE_PRODUCTS`, `STORE_TEST_ADAPTER_SECRET` (`.env.example`; no values). Bad values name the variable only.
* **Docs**: `docs/architecture/entitlements.md`, `docs/runbooks/entitlements.md`.

## Results (real commands, real output)

Environment: Windows 11, Node v24.21.0, PostgreSQL 18.6 in a throwaway Docker container on `127.0.0.1:55456` (local-only password, removed after the run; another container already on `127.0.0.1:55432` was left alone). The database address was never printed.

| Command | Result |
|---|---|
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm run build` | pass (81 schemas, 38 operations) |
| `npm test` | **1 failed**, 909 passed, 3 skipped (53 files passed, 1 failed, 1 skipped). The failure is `tests/foundation/store-offer-plan.test.ts` "matches the CSV on disk": the DC-055 CSV is stored LF in git and checked out CRLF on this Windows clone (`git ls-files --eol`: `i/lf w/crlf`, `core.autocrlf=true`), while the test compares bytes. DC-055 files and that test were not touched. Not caused by this ticket; not fixed here. |
| `npm run test:startup` | pass (2) |
| `npm run test:compat` | pass (27) |
| `npm run compat:check` | pass: "the current contract and migrations expand the previous supported build" |
| `npm run contracts:check` | pass |
| `npm run test:contracts` | pass (53) |
| `npm run security:scan` | 1187 files, 0 findings |
| `npm run test:entitlements:db` (new) | pass: 2 files, 48 tests |
| `tests/foundation/entitlements.test.ts` (new, in `npm test`) | pass: 18 |
| `npm run test:usage:db` | pass (34) |
| `npm run test:deletion:db` | pass (19) after one test edit, see below |
| `npm run test:scale:db` | pass (24) |
| `npm run test:jobs:db` | pass (31) |
| `npm run test:commands:db` | pass (17) |
| `npm run test:compat:db` | pass (7) |
| `npm run test:consent:db` | pass (9) |
| `npm run test:security:db` | pass (5) |
| `npm run test:identity:db` | pass (35) |
| `npm run test:tasks:db` | pass (12) |
| `npm run test:classification:db` | pass (23) |
| `npm run test:planner:db` | pass (7) |
| `npm run test:contracts:db` | pass (39 checks) |

Edits to existing tests, all additive: the DC-002 route list in `packages/contracts/tests/contracts.test.mjs` gained the 3 new operations; `scripts/contracts/test-db.mjs` expects the full list 001 to 011; the DC-040 classification map gained the 3 new tables; the "no sharing table" guard in `tests/deletion-db/schema-classification.test.mjs` now exempts `store_subscriptions` by name (its regex matched the word "subscription"; the table is a billing record, not sharing).

What the new tests prove (names are in the test files):

* every lifecycle state through the service: pending, active (Pro and Pro Plus), grace (inside and past), cancel (access kept to period end), refund (immediate loss), expiry by notice, expiry by the clock alone (real 1.5 s wait, no notice), restore after expiry, billing retry then recovery, a missing end time grants nothing; Google names through the same path.
* out-of-order: late older events are `stale`; a refund is not undone by an earlier renewal; equal-time events converge in either order; an older proof cannot revive an expired subscription; an event for an unbound subscription is kept and replayed in store-time order.
* duplicates: a replay changes nothing and leaves one ledger row; 10 concurrent deliveries over two pools apply exactly once.
* cross-account: a proof with another account's token, a proof with the caller's token for another account's subscription, and a proof with no token are all refused with the same message; ownership never changes; the other account's access is unaffected.
* forged input: bad signature, tampered body, garbage, unknown product, far-future time (proofs 422); unsigned, wrong-signature and tampered notifications (401, nothing recorded); unreachable store (503, nothing changes).
* HTTP: sign-in required; extra fields such as `tier` rejected; two replicas see one state; webhook needs no sign-in but a signature; throttle `429`; commands and voice refused for Free, open while active, closed after a refund, provider never called when refused; classification admission follows the subscription and still needs AI consent; the allow-list still works.
* free core: tasks create/read/edit/delete, lists, availability, schedule and planning work with no subscription, after expiry and after a refund, and the task rows and versions are identical before and after expiry. A static test fails if any `modules/domain` file mentions entitlements.
* deletion: deletion notice present while paid; rows cascade with the account; the id-only ledger stays; a late notice for the erased account is `unbound`; a new account cannot claim the old purchase.

## Verified by test double only, and what needs real store access

Everything above runs against `TestStoreAdapter`. It proves what the **server does when an adapter answers as specified**. It proves nothing about Apple or Google.

Not built and not verified (needs owner credentials and sandbox accounts, none were available, and no store network call was made):

* **Apple**: App Store Server API client (JWT with the owner's key), signed transaction (JWS) and signed notification (V2) verification including the x5c chain to Apple's root, `appAccountToken` check, `originalTransactionId` as `subscription_ref`, environment (sandbox or production) handling, the notification URL.
* **Google**: Play Developer API `subscriptionsv2` client (service account), Pub/Sub push authentication (OIDC token check), RTDN parsing, `obfuscatedExternalAccountId` check, linked purchase token handling.
* Store product ids (`STORE_PRODUCTS`): DC-055 still has `appleProductId`/`googleSubscriptionId` null.
* The real notification field names and subtypes behind `APPLE_NOTIFICATION_MAP` and `GOOGLE_NOTIFICATION_MAP`. They come from the stores' public documentation as known when this was written, not from a sandbox event; each real adapter must test its own mapping against sandbox events.
* End-to-end purchase, renewal, grace, refund and restore in a store sandbox.

## Limits and assumptions

* No real store adapter. In production, with `ENTITLEMENTS_ENABLED=true` and nothing else, every verify call answers `503` and every account stays Free unless it is on an allow-list. That is the safe default.
* **Binding is mandatory.** A purchase without the account's binding token is refused, so this only works if DC-057 passes the token from `GET /entitlements` to the store at purchase time. Purchases made before that cannot be linked (assumption; the safer option, but a product decision).
* **Google purchase token.** The adapter's `subscription_ref` is all the database keeps. If the Google adapter needs the purchase token to reconcile, it must keep it itself (encrypted, with key management that is not designed here) or rely on notifications and the voided-purchases API. Open design point.
* **No re-linking after deletion.** A deleted account's purchase cannot be claimed by a new account (the purchase carries the old binding token). This follows "no cross-account transfer"; the owner may want a support path.
* Both tiers grant the same three capabilities; quotas differ only through DC-048/DC-065. `ad_free` is returned to the client; no server code depends on it.
* Billing hold and pause map to `on_hold` (no access, reconciled; shown to clients as `expired` because the contract enum is unchanged). Whether the UI should show a hold separately is still an owner decision.
* A notification that carries only new dates (for example an Apple renewal extension) and maps to "no change" is stored `ignored`; reconciliation corrects the dates later. A `null` period end in a notification means "not specified".
* Throttle for verify and restore is in memory per API instance (same pattern as DC-029), so the real limit is the per-instance limit times the instance count.
* The reconcile job is a scheduled script, not a DC-045 queue job: the DC-045 job kinds are frozen in the contract (`classification`, `transcription`, `planning`) and a new kind would be a larger contract change. Scheduling it is a deployment task (DC-030/DC-044). Terraform (`infra/terraform`) was not changed: `ENTITLEMENTS_ENABLED` and `STORE_PRODUCTS` are not wired into the platform variables yet.
* The 15 minute future-time guard and the 6 hour reconcile staleness are starting values. **Known limit (review point 2, behaviour not changed):** an observation up to 15 minutes ahead of the server clock is accepted and advances the ordering key, so genuine events with an earlier store time are recorded `stale` until the store's time passes it. A clock that runs ahead can therefore hold a newer real event back for up to 15 minutes; reconcile repairs it once the store's reading is later than the accepted time, and a refused webhook (422) is retried by the store. Trade-off: less tolerance refuses legitimate events under clock drift, more tolerance lets a skewed event shadow newer ones longer. Possible small, safe follow-up (not applied): make the tolerance a setting (for example `ENTITLEMENT_FUTURE_TOLERANCE_SECONDS`, default 900) and log each refused event with its platform and skew, so operators can see drift before choosing a value. A larger redesign (ordering key that ignores far-ahead store times) needs a decision on which clock to trust.
* `store_subscriptions.updated_at` means "last changed or last reconciled", which is what the reconcile query needs.
* The DC-055 CRLF test noted in Results was fixed on `main` (PR #81) and passes on this branch. Database suites were run only on the throwaway container, and `test:e2e` (browser) and the mobile checks were not run: no web or mobile code changed.

## Review fixes (PR #77 review)

Reviewer points and what was done:

1. **Billing hold lost recovery (fixed).** Google `ON_HOLD` and `PAUSED`, and Apple `DID_FAIL_TO_RENEW` without grace, used to map to `expired`, which reconcile does not read. They now map to a new internal state `on_hold`: no access (same database-clock rule, `grantsAccess` is false), shown to clients as `expired` (contract enum unchanged, `contracts:check` clean), and included in the reconcile query and its index. A lost `SUBSCRIPTION_RECOVERED` is repaired by the next reconcile when the store reports the subscription active. Unchanged: ordering (an older store reading cannot lift a hold a newer notice set), deduplication, owner never updated (no transfer), a truly `expired` or `refunded` subscription is not reconciled and stays expired. Migration 011 (new; 010 untouched) widens `store_subscriptions.state` and `store_events.mapped_state` CHECK constraints and rebuilds the reconcile index. Rows already stored as `expired` before 011 stay `expired`; a later notice or proof still applies normally. An `on_hold` row is re-read every 6 hours until the store changes state; there is no cap on how long.
2. **15 minute future tolerance (documented, not changed).** See Limits and `docs/architecture/entitlements.md`.
3. **Test adapter guard (fixed).** `assertTestAdapterAllowed` (`entitlements/config.ts`) allows the signed test adapter only when `PLANPAL_ENV` is explicitly `local` or `test` and `NODE_ENV` is not `production`. Unset, `staging`, `production`, `prod`, a typo, or `NODE_ENV=production` all stop startup with `Invalid environment configuration: STORE_TEST_ADAPTER_SECRET.` (the secret value never appears). `server.ts` and the reconcile job use it; `server.ts` still refuses the secret when `ENTITLEMENTS_ENABLED` is not `true`. Note: an unset `PLANPAL_ENV` now refuses (before, only production names refused), so a local run that sets the secret must set `PLANPAL_ENV=local` (as `.env.example` does).

Tests added: `tests/entitlements-db/service.test.mjs` (7: on hold is Free and stored `on_hold`; lost RECOVERED then reconcile restores; hold still reported as hold stays Free and keeps being checked; truly expired stays expired and is not reconciled; older reading cannot lift a hold; reconcile keeps the original owner and a second account cannot claim it; ledger keeps `on_hold`), `tests/foundation/entitlements.test.ts` (state list, maps, `on_hold` grants nothing and reads `expired`, guard matrix), `tests/foundation/startup.test.ts` (4 spawned-process cases: staging, production, unset name, `NODE_ENV=production`; exit 1, message names the variable, secret absent). Existing tests changed: state list and maps in `tests/foundation/entitlements.test.ts`, migration list in `scripts/contracts/test-db.mjs`.

Results after the review fixes (real commands; throwaway PostgreSQL 16 container on `127.0.0.1:55432`, local-only password, removed afterwards; database address never printed):

| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm run build` | pass (81 schemas, 38 operations) |
| `npm test` | **1 failed**, 914 passed, 3 skipped. The one failure is the known DC-055 CRLF test `store-offer-plan.test.ts` "matches the CSV on disk" (unchanged, not touched here) |
| `npm run test:startup` | pass (6, 4 new) |
| `npm run test:compat` | pass (27) |
| `npm run compat:check` | pass (needed the `contract-approved: DC-056` marker in migration 011, see Follow-ups 6b) |
| `npm run contracts:check`, `npm run test:contracts` | pass (53) |
| `npm run security:scan` | 0 findings |
| `npm run test:entitlements:db` | pass: 2 files, 55 tests (7 new) |
| `npm run test:compat:db` | pass (7) |
| `npm run test:contracts:db` | pass (39 checks; its migration list now includes 009 to 011) |
| `npm run test:deletion:db` | pass (19) |
| `npm run test:usage:db` | pass (34) |

Earlier run (before renumbering). See the renumbering section below for the current results.

## Current status and blocked items (branch head after merging `main`)

Run without Docker and without store credentials:

| Command | Result |
|---|---|
| `npm run lint`, `npm run typecheck` | pass |
| `npm test` | pass: 935 passed, 3 skipped, 0 failed (55 files passed, 1 skipped) |
| `npm run test:contracts` | pass (53) |
| `tests/foundation/entitlements.test.ts` | pass (19) |
| `tests/foundation/startup.test.ts` | pass (6). Its spawned-process tests now have a 60 s timeout; under full-suite load they exceeded vitest's 15 s default |

Blocked or not run, with the missing dependency for each:

* **Database-backed suites** need a running PostgreSQL (see the renumbering section for the last full run).
* **Real Apple and Google adapters and sandbox tests** need store credentials, sandbox accounts, and DC-055 product IDs (`STORE_PRODUCTS` is unset).
* **`ad_free` enforcement** is not decided. No server code reads it, and the mobile app has no ad SDK. This is a product decision, not a DC-056 defect.
* **Migration 011 approval** (`contract-approved: DC-056`) needs reviewer confirmation.
* **Terraform wiring** for `ENTITLEMENTS_ENABLED`, `STORE_PRODUCTS`, and the reconcile schedule is not done (DC-030/DC-044).
* **Owner decisions** on the support path for purchases made without a binding token, and on whether billing hold shows as its own UI state, are still open.

## Operator documentation

`docs/runbooks/entitlements.md` (turn-on steps, support questions, read-only SQL checks, incidents) and `docs/architecture/entitlements.md` (rules and interfaces). No key, token or credential is in either.

## Follow-ups

1. Real Apple and Google adapters, their store-sandbox tests and the webhook URLs (needs owner store access; DC-055 product ids).
2. DC-057: pass `account_binding_token` to the store at purchase, call verify after purchase and restore on reinstall, show `deletion_notice` before account deletion, use `ad_free`.
3. Wire `ENTITLEMENTS_ENABLED` and `STORE_PRODUCTS` into Terraform and the deployment, and schedule `jobs:entitlements:reconcile`.
4. Add an alarm on repeated webhook `401` and on `unbound` events that never bind.
5. Owner decisions: support path for a purchase made without a binding token or by a deleted account; whether billing hold should read as its own state in the UI (needs a contract enum change).
6a. Future-time tolerance: make it configurable and observable (review point 2, see Limits).
6b. Migration 011 carries `-- contract-approved: DC-056` because widening a CHECK needs `DROP CONSTRAINT`, which the expand-only lint refuses. Reviewer to confirm that approval (reasoning is in the migration header).
6. Fix the DC-055 CSV test for CRLF checkouts (owner of DC-055). Done on `main` by PR #81; no longer open.

## Renumbering after review (PR #77, Marie's blocking points)
* `main` already holds `009_dc059_referral_ledger.sql`. Ours were renamed so they sort after it: `009_dc056_entitlements.sql` is now `010_dc056_entitlements.sql`, and `010_dc056_entitlement_on_hold.sql` is now `011_dc056_entitlement_on_hold.sql`. Every reference was updated (SQL header comments, docs, tests). The `-- contract-approved: DC-056` marker stays on 011.
* `scripts/contracts/test-db.mjs` now has one assertion that lists all eleven migrations in order. The two conflicting assertions are gone.
* Merged `origin/arda-dc-056` (reviewer merge 3eb46d4), then `origin/main`, locally. No conflicts.
* Order check: a database with main's 001 to 009 applied first, then this branch's migrate run, applies only 010 and 011 and ends with all eleven. A fresh database applies all eleven, and a second run changes nothing.
* Checks run on the merged branch (PostgreSQL 18.6 throwaway container, 127.0.0.1 only): lint, typecheck, build, test:startup, test:compat, compat:check, contracts:check, test:contracts, security:scan and `npm test` all pass. DB suites all pass: entitlements, referral, contracts, compat, deletion, usage, jobs, identity, profile, tasks, availability, planner, apply, commands, planner-race, schedule, classification, security, consent, scale. Not run: test:e2e, mobile checks.
