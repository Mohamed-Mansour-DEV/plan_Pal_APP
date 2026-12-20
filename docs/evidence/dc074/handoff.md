# DC-074 Commercial release acceptance: handoff

**Owner:** C (Marie) · **Reviewer:** B (Arda) · **Base:** origin/main 7df894e · **Date:** 2026-12-20

## Status: NOT ACCEPTED

The acceptance runner works, and every automated check that can run here passes. The commercial release is still **not accepted**, because 15 owner-side blockers are open (store adapters, store products, live provider run, visual QA on a release candidate, final privacy forms, owner prices). This ticket does not close them. It records them, measures what can be measured, and makes the final sign-off one command.

```
npm run release:commercial          # runs every row, writes ~/dc074-acceptance.txt (redacted), exit 0 only if all ACCEPTED
npm run release:economics           # regenerates docs/evidence/dc074/unit-economics.md
node scripts/release/launch-gate.mjs   # DC-064 gate (BLOCKED while blockers are open)
```

## Acceptance matrix (sandbox run 2026-12-20, `logs/acceptance-sandbox.txt`)

| row | item | verdict | open blockers |
|---|---|---|---|
| A-01 | Free task-to-schedule journey, provider calls disabled | **ACCEPTED** | none |
| A-02 | Hard budget limits under concurrency | PASSED LOCALLY, BLOCKED | B-9 |
| A-03 | Paid AI and voice flows and limits | PASSED LOCALLY, BLOCKED | B-15 |
| A-04 | Single-period referral renewal | PASSED LOCALLY, BLOCKED | B-4 |
| A-05 | Tenant isolation | **ACCEPTED** | none |
| A-06 | Refunds | PASSED LOCALLY, BLOCKED | B-1, B-8 |
| A-07 | Account restore | PASSED LOCALLY, BLOCKED | B-2 |
| A-08 | Ads give no grants and are absent on both paid tiers | PASSED LOCALLY, BLOCKED | B-6 |
| A-09 | Billing (tiers, monthly and annual) | PASSED LOCALLY, BLOCKED | B-1, B-2, B-3, B-14 |
| A-10 | Templates | PASSED LOCALLY, BLOCKED | B-3 |
| A-11 | Institution licenses | **ACCEPTED** | none |
| A-12 | Worst-case unit economics | PASSED LOCALLY, BLOCKED | B-7, B-9 |
| A-13 | Actual visual QA | NOT RUN (owner evidence only) | B-12, B-16 |
| A-14 | Privacy declarations, support playbook, revenue reports, release manifest | PASSED LOCALLY, BLOCKED | B-11, B-12 |
| A-15 | No unresolved commercial release blockers | PASSED LOCALLY, BLOCKED | all open |

Result: 3 ACCEPTED, 11 PASSED LOCALLY / BLOCKED, 1 NOT RUN.

"PASSED LOCALLY" means the tests ran and passed against a local PostgreSQL and local stand-ins. It is **not** a sandbox store purchase or a live provider call. Nothing mocked is counted as live: paid AI and voice (A-03) used the local provider stand-in, so it stays blocked by B-15.

## What was measured

- **Unit economics** (`unit-economics.md`, from code defaults and the ASSUMED price book): worst case pro $7.11/month, pro_plus $23.58/month. The DC-065 money ceilings ($9 / $30) sit above this, so the allowance is the binding limit. Break-even list price at 30% store fee plus the largest 30% referral discount: pro $14.51, pro_plus $48.12. All inputs are placeholders until the owner sets them (B-7, B-9).
- **Budget concurrency:** 60 parallel reservations over two replicas never overspend (`test:budget:db`); 10,000 Free writes made 0 jobs, 0 ledger rows and 0 provider calls.
- **Full DB run:** all 29 `test:*:db` suites pass (exit 0) on origin/main + this branch.

## Changes in this branch

| file | change |
|---|---|
| `scripts/release/commercial-matrix.mjs` | the 15 acceptance rows, their evidence and their blockers |
| `scripts/release/commercial-acceptance.mjs` | runner; redacts the database URL and passwords from logs |
| `scripts/release/unit-economics.mjs` | worst-case cost and break-even report |
| `scripts/release/manifest.mjs` | release manifest now records `commercial_acceptance` and `unit_economics` |
| `scripts/db/dc046-lib.mjs` | **test-harness fix** (below) |
| `tests/foundation/commercial-release.test.ts` | 9 tests: matrix coverage, files exist, every `-t` filter matches a real test, blockers registered, economics numbers, report has no drift |
| `docs/evidence/dc064/blockers.json` | refreshed against 7df894e: B-10 closed (DC-065 merged); B-6, B-9 updated; B-14, B-15, B-16 added |
| `docs/runbooks/commercial-support.md` | support playbook: plans, refunds, restore, referrals, ads, institutions, escalation |
| `package.json` | `release:commercial`, `release:economics` scripts |

### Test-harness fix (`dc046-lib.mjs`)

The first full run showed three suites (`usage`, `entitlements`, `org-budgets`) exiting 1 while printing "all tests passed". Cause: `dropScratchDatabase` ran `DROP DATABASE … WITH (FORCE)` while a suite's pool was still closing. Postgres terminated that connection (57P01), the closing client had no error listener, and vitest reported an uncaught exception. This is the same intermittent failure seen in the DC-066 review. The fix waits up to 10 s for the scratch database's connections to close before the forced drop. No test or assertion was changed. After the fix each of the three suites passed 3 times in a row with no unhandled errors, and the full 29-suite run passed.

## Privacy declarations

Checked, no change needed for this build: the mobile privacy manifest (`apps/mobile/app.config.ts`) declares no tracking and no ad SDK, which matches the build, because the AdMob SDK is not installed (B-6). Store forms (App Privacy, Data safety) are not final and must be redone if ads ship (B-12).

## Checks

- typecheck, lint, `contracts:check`, `compat:check`, `security:scan`: pass
- `vitest run`: 66 files passed, 1113 tests passed (3 skipped, 8 todo)
- all 29 `test:*:db` suites: pass
- e2e: `journey-live`, `journey-isolation-live`, `templates-live`, `command-live`, `voice-live`: pass (sandbox, system Chrome)
- mobile jest `src/features/ads`: pass

## What is needed to reach ACCEPTED

The owner closes the blockers in `docs/evidence/dc064/blockers.json`, then runs `npm run release:commercial` on the release candidate. Visual QA (A-13) is recorded by a person on the DC-053 device matrix and cannot be automated.
