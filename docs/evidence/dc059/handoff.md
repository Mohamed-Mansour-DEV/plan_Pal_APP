# DC-059 handoff: qualified referral ledger

Owner B, reviewer A (SCRUM-94). Base: `main` at 01a2b73. Public publication remains an owner action.

**Honest scope:** the ledger (schema, SQL state machine, TypeScript service, tests, operator guide) is done. It is **not connected to real purchases**: DC-056 (verified store entitlements) does not exist, so `recordFirstPaid` / `recordRefund` are internal methods with no HTTP route. No API contract, no mobile UI, no vesting scheduler, no AWS.

| File | Purpose |
| --- | --- |
| `db/migrations/009_dc059_referral_ledger.sql` | tables, constraints, state-machine functions |
| `apps/api/src/modules/referral/{policy,ledger}.ts` | formula, code rules, service wrapper |
| `tests/foundation/referral-policy.test.ts` | formula n=0/1/2/5/10/11, cap, equality with DC-055 config |
| `tests/referral-db/` (`npm run test:referral:db`, CI step added) | 29 real-PostgreSQL tests with two API-replica pools |
| `docs/runbooks/referral-ledger.md` | operator guide |
| `apps/api/src/data/owner-migration.ts`, `tests/deletion-db/schema-classification.test.mjs`, `scripts/contracts/test-db.mjs` | new tables classified (erase on account deletion; excluded from owner moves because attributions cross owners); migration list updated |

## Acceptance

| Acceptance | State |
| --- | --- |
| n = 0/1/2/5/10/11 correct under cap | Passed (policy unit tests and DB tests; 10→30, 11→30) |
| Duplicates and self referrals rejected | Passed |
| Refunds and race conditions safe | Passed: concurrent first-paid, concurrent vest and refund-vs-vest across two pools; refunded friend cannot requalify |
| Friend erases after vesting, then refunds | Passed: the credit event keeps only a SHA-256 of the store subscription reference, so the reversal still works (review of PR #78) |
| A restored subscription of an erased friend cannot earn a second credit or stall vesting | Passed (review of PR #78): `already_credited`, and vesting closes a conflicting attribution instead of failing the batch |
| Fraud review and audit | Burst and reciprocal holds, approve/reject, audit rows: passed |
| Real purchase evidence | **Not available** (needs DC-056) |

Checks run locally (PostgreSQL 16.13): build, typecheck, lint, contracts:check, `npm test` 912 passed, and DB suites referral 29, usage 34, compat 7, identity 35, deletion 19, scale 24, contracts 39 checks. Mutation checks (removing the held guard; cap 40) made tests fail. Not run on PostgreSQL 18 locally; CI does.

No secrets are included.

Migration number: 009 is used here; DC-056 already uses 009 and 010 on its branch. Whichever merges second takes the next free number (011 if DC-056 merges first) and updates `scripts/contracts/test-db.mjs`.
