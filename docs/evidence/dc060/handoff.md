# DC-060 handoff: store-backed referral redemption

Owner C, reviewer B. Base: `main` at `11b35f9`. Depends on DC-055 (offer plan), DC-059 (credit ledger) and DC-056 (verified store events, PR #77): all three are in `main`.

**Honest scope: PARTIAL.** The reservation ledger, the verified-offer gate, the failure and reconciliation rules, the signer boundary, tests and the operator guide are built and tested on real PostgreSQL. **Nothing was redeemed in a store sandbox**: no offer exists in App Store Connect or Play Console, `config/store-offer-mappings.v1.json` is empty, so **both campaigns are blocked by design**. No real signature, no real store confirmation, no reconciliation lookup, no public route, no contract, no mobile screen.

## Acceptance

| Acceptance | State |
|---|---|
| Exact price/duration shown | **MET in the ledger.** The reservation stores and returns the offer price, regular price, currency, one billing period and the effective percent; it shows the effective percent, not the target, when the store price point differs. Not shown in any screen yet. |
| Duplicate device redemption safe | **MET.** Same request id returns the same reservation; a second device gets the existing reservation; 12 parallel requests over two replicas give one reservation; a second store event is logged and never counted. |
| Failure releases the grant only after reconciliation | **MET.** A failure keeps the reward held; release needs an expired offer and a store-verified read made after expiry; a late confirmation is never counted twice. The store lookup itself is **not built**. |
| Unsupported offer blocks the campaign | **MET.** One missing tier of 22 blocks the platform and territory; the shipped file is empty, so both are blocked. |
| Valid reward redeemed once through the supported store offer | **NOT MET end to end** (no store offer, no sandbox run, no real Apple or Google adapter in DC-056). Met in the ledger: one reward, one redemption. |
| No private keys in handoff | Yes. The signer is an interface; tests use a random per-run test secret. |
| No invoice manipulation | Yes, and a test checks the module only writes its own two tables. |

## Review fixes

1. **A redemption notice that arrives before the app verifies the purchase is no longer lost.** DC-056 stores such a notice as `unbound` and replays it once the purchase is bound. The replay did not carry the redemption, so the reservation stayed `reserved`. `store_events` now keeps the reservation id (uuid only) and the offer reference (new nullable columns, migration 012), and the replay confirms the redemption. Test: "a redemption notice that arrives before the app verifies the purchase…"; it fails without the fix.
2. **A store offer must be within 2 points of its tier** (store price points may move it; a mistyped price may not). Enforced by a CHECK in migration 012 and by `npm run billing:dc060:check`. Tests for both.
3. **Redeeming for an account with no profile row** answers "no reward" (409) instead of 500.

## Files

- `db/migrations/012_dc060_referral_redemption.sql`: `referral_offer_mappings`, `referral_redemptions`, `referral_redemption_events`, and the functions `referral_campaign_status`, `referral_redeem_reserve`, `referral_redeem_confirm`, `referral_redeem_fail`, `referral_redeem_expire_due`, `referral_redeem_reconcile`
- `apps/api/src/modules/referral/redemption.ts`: typed service, `OfferSigner`, `RedemptionLookup`
- `config/store-offer-mappings.v1.json` (empty), `scripts/billing/dc060-offer-mappings.mjs` (+ `.d.mts`): validate and load verified offers; `npm run billing:dc060:check`
- `tests/redemption-db/` (`npm run test:redemption:db`, CI step added): 37 PostgreSQL tests; `tests/foundation/offer-mappings.test.ts`: 6 tests
- `docs/runbooks/referral-redemption.md`: operator guide
- `tests/deletion-db/schema-classification.test.mjs`, `apps/api/src/data/owner-migration.ts`, `scripts/contracts/test-db.mjs`: new tables classified, migration list updated

## Decisions that need the owner

1. Apple: DC-055 chose offer codes, which need a pool of one-time codes that nothing here can issue. This ticket supports Apple promotional offers instead. Confirm, or the Apple campaign stays blocked.
2. One reward per new qualified friend, redeemed once; one billing period; reservation lifetime default 1 hour.
3. Create the 22 offers per platform and territory in the stores and redeem each once in a sandbox. Until then no campaign opens.

## Migration number

`012_dc060_referral_redemption.sql` follows DC-056's 010 and 011 (in `main`). DC-058 (PR #83) also used 012; it is renumbered to `013_dc058_plan_metering.sql` and merges after this PR, so every database applies 012 (DC-060) then 013 (DC-058).

No secrets are included.
