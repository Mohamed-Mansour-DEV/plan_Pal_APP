# Monetization launch (DC-064)

Use this to decide whether paid plans, referrals and ads may launch. Each feature has its own runbook; this page connects them and holds the owner-only steps.

| Area | Runbook |
|---|---|
| Entitlements (DC-056) | `entitlements.md` |
| Paywall and subscriptions (DC-057) | `subscriptions.md` |
| Plan metering and wallets (DC-058) | `plan-metering.md` |
| Referral ledger, redemption, screens (DC-059/060/061) | `referral-ledger.md`, `referral-redemption.md`, `referral-experience.md` |
| Revenue reporting (DC-063) | `revenue-reporting.md` |
| Store submission (DC-054) | `owner-publishing.md` |

## The gate

```powershell
npm run release:acceptance   # all monetization PostgreSQL suites + gate tests + gate; log in dc064-acceptance.txt
npm run release:gate         # BLOCKED (exit 1) until every blocker is closed with evidence
npm run release:manifest     # server half of the release manifest (commit, migrations + checksums, env var names, gate)
```

**What the gate checks**
- The blockers in `docs/evidence/dc064/blockers.json`.
- Every user-facing offer or reward sentence in the web app, the mobile app and the store listing. Each one must be approved and redeemable (`approved-offers.json`), or recorded by an open blocker.
- Ad and tracking SDKs in both lockfiles.

**To close a blocker:** set `"state": "closed"` and `"evidence": "<repository path>"`. The gate refuses evidence that does not exist. Only real store sandbox or production evidence counts; a test double never does.

## Owner-only steps

1. **Policy (B-7):** write and sign `docs/policy/monetization.md`. It covers:
   - prices per store and region;
   - trial;
   - every discount;
   - referral terms (14-day window, one reward per qualified friend, monthly plans only, as DC-061 built);
   - refund policy;
   - paid allowances (B-9).

   Then list each approved, redeemable offer in `approved-offers.json`.
2. **Product IDs (B-3):** create the products in App Store Connect and Play Console. Record the IDs (IDs only, never keys) in `docs/policy/store-products.md`, fill `PLAN_PAL_STORE_PRODUCTS`, and have a second person check the list against both consoles and sign it.
3. **Store offers for referrals (B-4):** follow decisions 1–3 in `docs/evidence/dc060/handoff.md`. Choose the Apple offer type, provide the signing key through the secret store (never in the repository), and create and sandbox-redeem the 22 offers.
4. **Sandbox runs (B-1, B-2):** run the purchase, renew, refund and restore checklist in `subscriptions.md` on an iOS sandbox account and a Play test track. Save the results under `docs/evidence/`.
5. **Support and refund workflow (B-8):** fill in and sign:

   | Item | Decision |
   |---|---|
   | Support channel and address | |
   | First-response time | |
   | Store refunds | Apple and Google decide. Point the user to the store; the app follows the store's notice (DC-056 revokes access at once, DC-058 revokes unused bought units, DC-059 reverses referral credit) |
   | Who can approve a goodwill credit | |
   | Where each refund and credit is recorded | DC-063 revenue import (refunds), support log |
6. **Disclosures (B-12):** after a release candidate exists, follow `owner-publishing.md` and `release/store-assets/claims-checklist.md`. Redo App Privacy and Data safety if ads (DC-062) ship.

## Never

- Commit private keys, store shared secrets, service-account JSON or API keys, or put them in a ticket or handoff.
- Advertise an offer that nobody can redeem (the gate blocks it).
