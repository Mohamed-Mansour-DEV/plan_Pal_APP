# Store-backed referral redemption (DC-060): operator guide

Code: `apps/api/src/modules/referral/redemption.ts`, migration `db/migrations/012_dc060_referral_redemption.sql`, offers file `config/store-offer-mappings.v1.json`, check script `scripts/billing/dc060-offer-mappings.mjs`. Builds on the credit ledger of DC-059 ([guide](referral-ledger.md)) and the offer plan of DC-055.

## What it does

A referrer who earned a discount (DC-059) can redeem it **once** as a **store offer** on their own next monthly Pro or Pro Plus period. The store prices and bills the offer. This software does not change an invoice, a price or a charge; it only:

1. checks the reward is real and unredeemed, and the store offer exists and is verified,
2. remembers the **exact terms shown** (offer price, regular price, currency, one billing period, earned and effective percent),
3. settles the reservation from a **store-verified** confirmation, or releases it only after the store itself confirms nothing was redeemed.

The reward is "the standing at the referrer's latest credit grant". It is redeemed once. A new qualified friend (a new grant) makes a new reward. A refund of a friend after redemption does not claw anything back: the redemption is flagged `standing_dropped` for the operator.

## Lifecycle

`reserved` → `consumed` (store confirmed) · `reserved` → `failed` (declined, cancelled, store error, or expired) → `released` (reconciliation) or `consumed` (reconciliation found it was redeemed).

- A **failure never frees the reward by itself.** A second request, even from another device, gets the same held reservation (`in_progress`).
- **Release needs three things:** the reservation failed or expired, the offer's signed lifetime is over, and a store-verified read made **after** that moment says nothing was redeemed. Before that the answer is `too_early` and nothing changes.
- A late store confirmation for a released reward is recorded as redeemed if nothing else holds the reward; if the reward was already handed out again and redeemed, it is logged as `late_redemption_conflict` and not counted twice.
- A second, different store event for an already redeemed reward is logged as `duplicate_store_redemption` for the operator. We cannot stop the store from selling it twice; we never count it twice.

## The campaign is blocked unless every offer is verified

Each offer's real discount (from its store prices) must be within **2 points** of its tier, for example 8–12% for the 10% tier. Store price points can force a small difference; anything larger is refused by the database and by `npm run billing:dc060:check`, so a mistyped price is never sold.


A platform and territory is **open** only when all 22 offers exist (2 monthly plans × 11 tiers: 10, 12, … 30 percent). One missing tier blocks the whole platform and territory, because the rule forbids silently omitting a tier. Annual plans earn no reward (DC-055).

`config/store-offer-mappings.v1.json` ships **empty**: no offer has been created in a store or proven in a sandbox, so **both campaigns are blocked**. To add an offer: create it in App Store Connect or Play Console, redeem it once in a sandbox, then add one entry with the evidence id in `sandboxEvidence`. Never put a key, token or credential in this file (the check rejects unknown fields).

```powershell
npm run billing:dc060:check                       # validates the file, prints OPEN or BLOCKED per platform and territory; changes nothing
$env:DATABASE_URL = "<production url>"; node scripts/billing/dc060-offer-mappings.mjs --load   # loads the verified offers; the database then decides
```

```sql
SELECT referral_campaign_status('google', 'US');   -- open | blocked
SELECT platform, territory, count(*) FROM referral_offer_mappings GROUP BY 1, 2;   -- 22 means complete
```

**Apple:** DC-055 chose Apple *offer codes*. A server cannot issue those without a pool of one-time codes, which does not exist. This ticket therefore supports Apple **promotional offers** (the server signs the offer for one account) and Google Play offers. Until the owner confirms promotional offers for Apple, the Apple campaign stays blocked. This is a decision for the owner, not something the code can settle.

## Operator commands (psql on the production database)

```sql
SELECT referral_redeem_expire_due();              -- reservations nobody finished -> failed; run at least every few minutes
SELECT id, state, failure_reason, expires_at FROM referral_redemptions WHERE state = 'failed';    -- waiting for reconciliation
SELECT * FROM referral_redemption_events WHERE redemption_id = '<id>' ORDER BY id;               -- what happened, in order
SELECT * FROM referral_redemptions WHERE standing_dropped;                                       -- redeemed after the credit was reversed
SELECT * FROM referral_redemption_events WHERE event IN ('duplicate_store_redemption', 'late_redemption_conflict', 'offer_mismatch');
```

Reconciliation is `ReferralRedemption.reconcileDue(lookup)`. It needs a `RedemptionLookup` that reads the store's own record; that lookup is **not built** (it needs DC-056 and store credentials). A scheduler is not wired: until it is, failed reservations stay held, which is the safe side.

## How it connects to DC-056 (merged)

- **Subscriber state and binding:** `reserveForAccount(owner, ...)` reads both from DC-056's rows. State comes from `store_subscriptions` and the database clock: access now = `active`; store grace or hold = `grace_or_billing_retry`; a subscription that no longer gives access (expired, refunded, past its end) = `expired`; none or unpaid = `new_or_free`. The binding token is the account's `store_account_bindings` token. The client supplies neither. Plain `reserve` exists for tests and takes them as arguments; do not expose it.
- **Confirmation:** `EntitlementService` is constructed with `onOfferRedeemed: confirmRedemptionFromStoreEvent`. When an authenticated store event carries `redemption: { id, offerRef }` and its subscription is bound, the hook runs **inside the event's transaction**, with the owner taken from the subscription row. Stale lifecycle events still confirm (a redemption is a fact). A malformed id, a different offer, or another account's subscription confirms nothing.
- **What the real adapters must do:** fill `StoreEvent.redemption` from the store's own data (Apple: the promotional offer identifier and the nonce; Google: the offer id and the account identifier we set to the reservation id). The test adapter does it from a signed claim; no real adapter exists yet.
- **Gap:** an event for a subscription no account owns yet is kept by DC-056 and replayed after binding, but the replay does not carry the redemption, so that confirmation is not applied. The reconciliation lookup would fix it, and it is not built. The reservation then stays held (the safe side).

No HTTP route exposes any of this; no API contract or mobile screen exists yet.

## Safety rules kept

- No invoice, price, charge or refund is touched. The only writes are to the two `referral_redemption*` tables, through SQL functions.
- No private key in the repository. `OfferSigner` is an interface; the tests use a signer with a random per-run secret. The production signer needs the owner's store key from a secret store and does not exist.
- A reservation is signed only while open, and only after the database committed it. A confirmed, failed or expired reservation is never signed.
- Store event ids, reconciliation proof ids and subscription references are kept only as SHA-256 digests.
- Account erasure removes every reservation and event of the person (classified `erase`); a later confirmation finds nothing.

## Proposed, awaiting owner confirmation

One reward per new qualified friend; one reservation lifetime default of 1 hour (bounds 1 minute to 24 hours); one billing period as the offer length; Apple promotional offers instead of offer codes. These are defaults, not approved values.

## Not done

No real Apple or Google call, no sandbox redemption, no real signature, no reconciliation lookup, no scheduler, no public API route, contract or mobile screen. Tested on PostgreSQL 16 locally; CI runs 18.
