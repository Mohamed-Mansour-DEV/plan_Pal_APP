# DC-064 Handoff: Monetization acceptance and owner handoff

| Field | Value |
|---|---|
| Ticket | DC-064 (SCRUM-99) |
| Owner / Reviewer | C (Marie) / B (Arda) |
| Base | `origin/main` at `457a8fb`; branch `feature/dc-064-launch-gate` |
| Status | **Gate and acceptance run built. Monetization is BLOCKED: 13 open blockers**, every one taken from the DC-055 to DC-063 handoffs. No store sandbox purchase, refund, restore or redemption has been run anywhere in the project |

## What this adds

| Part | File |
|---|---|
| Acceptance run: all monetization PostgreSQL suites, gate tests, gate; writes `dc064-acceptance.txt` | `scripts/release/monetization-acceptance.mjs` (`npm run release:acceptance`) |
| Launch gate | `scripts/release/launch-gate.mjs` (`npm run release:gate`) |
| Server release manifest (pairs with the DC-042 mobile manifest) | `scripts/release/manifest.mjs` (`npm run release:manifest`) |
| Checks: offer and reward copy (web, mobile, store listing), ad SDKs (both lockfiles), register validation | `scripts/release/monetization.mjs` |
| Blocker register, approved offers | `docs/evidence/dc064/blockers.json`, `approved-offers.json` |
| Tests | `tests/foundation/monetization-gate.test.ts` (in `npm test`) |
| Owner steps and support/refund workflow | `docs/runbooks/monetization-launch.md` |

## Acceptance → state

| Acceptance | State |
|---|---|
| No advertised unredeemable discount | **Not met, recorded.** The web copy "Invite friends to earn a discount on your next billing period." (B-5) and the mobile referral reward sentences (B-4: no store offers exist, though the screen honestly says redeeming is not available yet). Any NEW offer sentence that is neither approved-and-redeemable nor recorded fails a test |
| Owner-approved policy exists | Open (B-7) |
| Production IDs reviewed | Open (B-3); procedure in the runbook |
| Support/refund workflow ready | Open (B-8); template in the runbook |
| Every commercial blocker recorded | Done; the register is validated by a test |
| Purchase/renew/refund/restore/refer/redeem tests | **Server side run** (store adapters are test doubles); **sandbox not run** (B-1, B-2, B-4) |
| Ad/privacy/no-reward tests | Ads are not in main (B-6). Neither lockfile has an ad or tracking SDK |

## Evidence (assistant sandbox: Linux, Node 22, PostgreSQL 16; not your machine)

| Suite | Result |
|---|---|
| `test:entitlements:db` (DC-056) | 55 passed |
| `test:usage:db` (DC-048/058) | 67 passed |
| `test:referral:db` (DC-059) | 29 passed |
| `test:redemption:db` (DC-060/061) | 65 passed |
| `test:revenue:db` (DC-063) | 21 passed |
| `monetization-gate.test.ts` | 10 passed, 8 todo (sandbox or unmerged flows) |
| Launch gate | BLOCKED, 13 open, exit 1 (expected) |

## Limitations

- The offer scan matches English words. Translated copy needs its patterns added.
- No load test for purchase or notification traffic yet (B-13).
