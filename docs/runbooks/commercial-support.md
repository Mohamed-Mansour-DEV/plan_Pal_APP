# Commercial support playbook (DC-074)

This is for whoever answers customers about plans, credits, referrals, templates and institution licenses. Each row says what the customer sees, what to check, what to do, and which runbook has the details. The support channel, response times and who approves a goodwill credit are owner decisions (blocker B-8): the template is in `monetization-launch.md`.

**What the apps can do today.** Only subscriptions have a screen in the app (paywall, **Restore purchases**, manage; DC-057). Bought credits (top-up packs, DC-067) and template packs (DC-073) are **API only for now**: there is no purchase, restore or usage screen until DC-068 is merged (PR #96, blocker B-14). Never tell a customer to tap a button for credits or template packs; check their rows instead and escalate.

**Never:**
- ask a customer for a password, a store receipt file, or a card number;
- edit ledger, wallet, grant or spend rows by hand;
- promise a refund that the store, not us, decides.

## Plans and allowances (DC-056, DC-058, DC-065, DC-066)

| Customer says | Check | Do | Details |
|---|---|---|---|
| "I paid but I'm still Free" | Their entitlement state (`GET /api/v1/entitlements` as them, or the entitlement row) and whether the store verification is pending | Ask them to use **Restore purchases** in the app. If still pending after the store confirms, check the store notification log | `entitlements.md`, `subscriptions.md` |
| "My AI stopped working" (`QUOTA_EXHAUSTED`) | Their plan usage row for the running window, and the reset date (`period_end`) | Tell them the reset date. Manual task capture and planning always work. Bought credits (if any) are used after the plan allowance | `plan-metering.md`, `entitlement-lifecycle.md` |
| "I have an annual plan, why did it stop mid-year?" | Same as above | Annual plans get the monthly allowance every month, renewed on the subscription's day of the month; nothing carries over | `entitlement-lifecycle.md` |
| "It says too many requests" (`RATE_LIMITED`) | The request window (per minute / per day) | Wait for the window; this is not an allowance problem | `budget-ledger.md` |

## Refunds (store-decided)

| Case | What the system does | Support action |
|---|---|---|
| Subscription refunded by Apple or Google | Access is revoked when the store notice arrives (DC-056); the referral credit it earned is reversed (DC-059) | Point the customer to the store's refund status; nothing to do in our system |
| Top-up pack refunded | Unused bought units are removed; units already used are kept (DC-067) | Explain that only unused credits are removed |
| Template pack refunded | New imports of the pack are blocked; tasks already imported stay (DC-073) | Explain that their imported tasks are kept |
| Customer asks *us* for a refund of a store purchase | We cannot refund store purchases | Send the store's refund link (Apple: reportaproblem.apple.com; Google Play: order history) |

## Restore and new devices

| Case | Do | Details |
|---|---|---|
| New phone or reinstall: plan missing | **Restore purchases** in the subscription screen (same store account and same Plan Pal account) | `subscriptions.md` |
| Bought credits missing | Credits belong to the Plan Pal account, not the device: ask them to sign in to the same account; nothing needs restoring. Check the account's wallet rows. There is no credits screen yet (DC-068 not merged, B-14). A proof sent again to `POST /api/v1/wallet/purchases` answers `duplicate` and never adds twice | `topup-wallet.md` |
| Bought templates missing | **API only for now**: there is no template-pack screen. Check `template_pack_ownership` for the account (`revoked` means a refund). Restore is `POST /api/v1/template-packs/restore`, which only an app build with a pack screen can call; until then escalate to engineering | `template-ownership.md` |
| "Restore says it belongs to another account" | Purchases are bound to the account that bought them and are never moved between accounts | Ask them to sign in to the account that bought it |

## Referrals (DC-059, DC-060, DC-061)

| Case | Do | Details |
|---|---|---|
| "My friend subscribed but I got nothing" | Check the referral ledger: the friend must keep a paid plan through the qualifying window; refunds and fraud holds stop the reward | `referral-ledger.md` |
| "My discount was only for one month" | Correct: a referral reward is one billing period of the earned tier | `referral-redemption.md` |
| "I can't redeem my reward" | Store offers for rewards may not exist yet (blocker B-4); the screen says so | `referral-experience.md` |

## Ads (DC-062)

| Case | Do |
|---|---|
| "I pay but I see ads" | Ads are off for every paid plan (`ad_free`). Check the entitlement state, then ask them to restore purchases |
| "Can I watch an ad for credits?" | No. Ads never give credits, features or time |

## Institutions (DC-069, DC-070, DC-071)

| Case | Check | Do | Details |
|---|---|---|---|
| "New members can't join" (`CONTRACT_INACTIVE`) | Contract state: pending, suspended or past grace | Finance verifies the invoice claim; nobody else can activate a contract | `institution-contracts.md` |
| "We're out of seats" | Seat limit vs contracted quantity | The limit can't exceed the contract; a new contract term is needed | `organizations.md` |
| "Members' AI stopped" | The organization's per-seat and aggregate budget caps and its funding state (`GET /api/v1/organizations/{id}/budget`, readable by the org's owner, admin and billing roles) | Only a **finance operator** can change caps or funding (`PUT /api/v1/finance/organizations/{id}/budget`). The organization's owner or admin can read the report but cannot raise its own caps: send the request to a finance operator | `organization-budgets.md` |
| Admin asks to see a member's tasks | Never possible: no organization role can read task data | Explain the privacy rule | `organizations.md` |

## Escalate to engineering

- A charge with no grant after the store confirmed it, more than 1 hour later (check the budget ledger metrics in `budget-ledger.md` and the store notification log first).
- Any report that someone saw another person's or organization's data.
- A reservation or wallet balance that looks wrong. Do **not** correct it by hand.
