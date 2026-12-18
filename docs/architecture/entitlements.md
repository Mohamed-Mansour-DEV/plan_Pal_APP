# Verified subscription entitlements (DC-056)

Paid access (AI, voice, ad-free) follows what the app stores say, checked by the server. Nothing the app claims unlocks anything.

## What is free and what is paid

| Always free, never checks a subscription | Paid (Pro or Pro Plus, verified) |
|---|---|
| Task, list, availability and schedule CRUD, sync, deterministic planning, profile, consent, account deletion | `ai`: typed commands, automatic classification. `voice`: voice capture. `ad_free`: the paid-tier ad-free promise (checked by the client through `GET /entitlements`; no server feature depends on it yet) |

Both paid tiers grant the same three capabilities. They differ only in quotas (DC-048, DC-065). A static test fails if any `modules/domain` file mentions entitlements, and another fails if any module other than the three paid gates imports the entitlement service.

## Data

Migrations `db/migrations/009_dc056_entitlements.sql` and `010_dc056_entitlement_on_hold.sql` (adds the `on_hold` state: widens two CHECK constraints and the reconcile index, nothing else).

* `store_account_bindings`: one opaque random UUID per account. The app passes it to the store at purchase time (Apple `appAccountToken`, Google `obfuscatedExternalAccountId`). Erased with the account.
* `store_subscriptions`: one row per store subscription, `PRIMARY KEY (platform, subscription_ref)`, bound to one `owner_id` that is never updated. Holds product, tier, state, auto-renew, `period_end`, `grace_end` and the ordering key `(last_event_at, last_event_id)`. Erased with the account.
* `store_events`: ledger, `PRIMARY KEY (platform, event_id)` is the deduplication key. Holds id, store reference, type, store time, outcome, the mapped state and times (so an unclaimed event can be replayed) and a SHA-256 of the signed body. No owner column, no receipt, token, payload or key. Kept after erasure (classified `retain`), so a late or replayed message cannot revive anything.

## Lifecycle

States: `pending`, `active`, `grace`, `canceled`, `refunded`, `on_hold`, `expired`. Free is the absence of access, not a state. Restore is an action, not a state.

| State | Meaning | Access |
|---|---|---|
| pending | purchase started, not paid or approved | none |
| active | paid, renewing | until `period_end` |
| grace | renewal payment failed, store grace period | until `grace_end` |
| canceled | auto-renew off, paid period running | until `period_end` |
| refunded | refunded or revoked | none, at once |
| on_hold | store billing hold or pause (Google `ON_HOLD`, `PAUSED`; Apple billing retry without grace) | none. Reconciled: the job re-reads the store, so a lost recovery notice still restores access. Shown to clients as `expired` (the contract has no `on_hold` value) |
| expired | period over, never paid | none. Not reconciled: only a new proof or notice can reopen it |

A state never grants access alone: the database clock must also be before `period_end` (or `grace_end` in grace). A missing end time grants nothing. So an account returns to Free on time even when no expiry message arrives. Reads show a lapsed running state as `expired`.

Notification mapping is in `lifecycle.ts` (`APPLE_NOTIFICATION_MAP`, `GOOGLE_NOTIFICATION_MAP`), pure and unit tested. An unknown or unlisted type maps to "no change" and is recorded as `ignored`: an unrecognised message can never grant access. Google `ON_HOLD` and `PAUSED`, and Apple billing retry without grace, map to `on_hold` (no access). A recovery event, or a reconcile reading that says the store is active again, returns the account to `active` through the normal ordering rules; an older reading cannot lift a hold that a newer notice set. Each real adapter must still check these mappings against sandbox events.

## Rules

* **Binding.** A proof binds a subscription only if the purchase carries the calling account's own binding token. No token, another account's token, or a subscription already bound elsewhere gives the same `422 VALIDATION_ERROR` ("This purchase could not be verified for this account."), so a response never reveals another account. A first claim without a token is refused: sharing a receipt cannot give another person a subscription.
* **No transfer.** `owner_id` is never updated. After account deletion the purchase cannot be claimed by a new account, because the purchase carries the old binding token. Users must cancel in the store before deleting.
* **Ordering.** Every observation has the store's time. The newest `(time, id)` wins; an older one is stored as `stale` and changes nothing; equal times break ties on the event id, so replicas converge in any arrival order. The server's receive time is never used. An observation more than 15 minutes in the future is refused, so it cannot freeze a subscription. **Known limit:** an observation up to 15 minutes ahead of the server clock is accepted, and then older-timed genuine events are `stale` until the store's own time passes it. So a store or server clock that runs ahead can hold a newer real event back for up to 15 minutes (reconcile fixes it once the store's reading is later than the accepted time). A refused event is answered `422` and a store retries a webhook, so it is not lost. Trade-off: a smaller tolerance refuses legitimate events when clocks drift; a larger one lets a skewed event shadow newer ones longer. Follow-up: make the tolerance a setting and count refused events (see the handoff).
* **Deduplication.** A replayed event or proof inserts nothing and answers `duplicate`.
* **Early notices.** A notification for a subscription nobody owns is stored `unbound` and replayed, in store-time order, when a verified proof binds it. Unbound events older than 30 days are deleted by the reconcile job.
* **Reconciliation.** `EntitlementService.reconcile` re-reads the store for subscriptions untouched for 6 hours and applies the reading as an ordered observation. It repairs lost refunds, renewals, expiries and recoveries from a store hold: it reads subscriptions in `pending`, `active`, `grace`, `canceled` and `on_hold`. `expired` and `refunded` are not re-read. An `on_hold` subscription is re-read every 6 hours until the store reports another state. A store that cannot be reached changes nothing. `npm run jobs:entitlements:reconcile` runs it from a scheduler. It is a scheduled script like `jobs:retention`, not a DC-045 queue job: the DC-045 job kinds are frozen in the contract and this work has no user-visible job to poll.
* **Restore.** `POST /entitlements/restore` takes up to 10 proofs, verifies each and binds those that belong to the account. Foreign or forged proofs are skipped; if none link, `422`.
* **Fail closed.** A database fault while checking a capability throws (the caller answers 503); doubt never grants.

## Interfaces

* `GET /api/v1/entitlements` (`getEntitlements`): tier, capabilities, state, `access_until`, `auto_renew`, store, `account_binding_token`, `deletion_notice`, `checked_at`.
* `POST /api/v1/entitlements/verify` (`verifyPurchase`) and `POST /api/v1/entitlements/restore` (`restorePurchases`). Limited to 10 a minute and 200 a day per account (`429 RATE_LIMITED`).
* `POST /webhooks/store/{platform}`: signed store notifications. Outside `/api/v1`, so outside the sign-in boundary; its only credential is the store signature, checked by the adapter. Body cap 64 KiB. Not part of the client contract or `api.yaml`. Answers `200` with `{received, outcome}`, `401` for a failed signature, `503` when the store cannot be reached (so the store retries).
* Feature gate hook: `mayUsePaidFeature(allowList, gate, owner, capability)` in `entitlements/gate.ts`, used by command preview (`ai`), voice (`voice`) and classification admission (`ai`, same SQL in `ownerHasCapability`, so the worker re-checks it). The funded-test-account allow-lists still work and are OR-ed with entitlements. With `ENTITLEMENTS_ENABLED=true` the allow-lists may be empty.

## Account deletion

`deletion_notice` in `GET /entitlements` is non-null while a subscription is pending, active, in grace or canceled with time left: deleting the account does not cancel the store subscription, the user should cancel in the App Store or Google Play first, and a purchase cannot be moved to another account. DC-057's account screens should show it before the deletion confirmation. The deletion request contract (`DeletionRequest`, DC-002) was not changed. `store_account_bindings` and `store_subscriptions` are removed by the existing erasure through `ON DELETE CASCADE`; both are in the DC-040 classification test and the DC-046 owner-move list.

## Adapter boundary

`StoreAdapter` (`adapter.ts`) is the only place that knows Apple or Google: `verifyProof`, `verifyNotification`, `fetchSubscription`. The only implementation is `TestStoreAdapter` (HMAC-signed JSON, an in-memory store). The test adapter starts only when `PLANPAL_ENV` is `local` or `test` (`assertTestAdapterAllowed` in `config.ts`, used by the API and the reconcile job); anywhere else the process exits at startup. No Apple or Google network call, certificate chain or credential exists in this repository. See `docs/evidence/dc056/handoff.md` for what a real adapter must do.
