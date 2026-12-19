# DC-065 handoff: atomic AI quota and spending enforcement

```text
Ticket: DC-065. Owner B, reviewer C. Estimate 28 h.
Single final outcome: every paid AI request is admitted or rejected by one authoritative budget ledger.
Base: origin/main eb59f9d (DC-048 governor, DC-058 plan meter, DC-056 entitlements, DC-063 revenue, migration 014).
Branch: arda-dc-065 (pull request open, reviewer C).
Migration: db/migrations/017_dc065_budget_ledger.sql (new tables and functions only).
  015 (DC-069, PR #87) and 016 (DC-070, PR #88) are taken by open pull requests. If merge order changes, rename the file and
  update the list in scripts/contracts/test-db.mjs. Nothing else refers to the number.
```

## Design (written before the code)

### What is reused

| From | What | How it is reused |
|---|---|---|
| DC-048 `UsageGovernor` | `reserve` / `settle` / `admit`, daily per-owner and global counters, spike protection, `usage_events` (cost per unit), price book, `SpendOverBudget` | **Extended, not replaced.** The ledger runs inside the same reservation transaction, behind the same savepoint. |
| DC-058 `PlanMeter` | monthly allowances, wallets, `plan_usage_ledger`, release on failed call | Unchanged in meaning. The plan step now receives the caller's operation id instead of a random one, so one id keys both ledgers. |
| DC-056 entitlements, DC-063 revenue | tier lookup, revenue report | Untouched. The payer class (`pro`, `pro_plus`, `wallet`, `funded`) comes from the plan hold. |
| DC-029 `OwnerThrottle` | in-memory per-instance request limits | Kept as the cheap first line. |
| DC-040 / DC-046 | erasure map, owner-move table list | New tables classified in both (as DC-058 did). |

### What is unified

* **One period definition.** SQL functions `budget_period_start(kind)` / `budget_period_end(kind)`: `day` equals the DC-048 daily window,
  `month` equals the DC-058 plan period (test: "the SQL period functions match the DC-048 daily window and the DC-058 plan month").
* **One operation id.** The id that keys the new reservation row also keys `plan_usage_ledger`. A job attempt uses a stable id
  (`operationIdFor('classification', jobId, attempt)`).
* **One policy view.** `describePolicy` prints the DC-048 daily counts (`USAGE_*`), the DC-058 allowances (`PLAN_*`) and the new ceilings together.
  The new ceilings live in versioned policy (built-in defaults plus the newest `budget_policy` row). The old two keep their env variables.
  Moving them into the table is a follow-up: it would change how DC-048 and DC-058 are configured in production, which this ticket does not need.

### What is new

* `budget_policy` (versioned partial documents), `budget_period_owner` / `budget_period_global` (money, tokens, operations in flight per period),
  `budget_rate_owner` (request windows), `budget_reservation` (one row per paid request, primary key = operation id),
  `budget_spend` (append-only entries, unique operation id).
* Ceilings: per-owner money per day and month, per-owner tokens per month by payer class, one foreground operation in flight per owner,
  provider-wide money per day and operations in flight, per-request bounds by feature, per-route request windows shared by every replica.
* States: `reserved` -> `committed` | `failed` | `unknown` -> `reconciled`. A timeout keeps its money reserved until reconcile.
* `UsageGovernor.reconcile()` and `npm run jobs:budget:reconcile` (reaper); metrics `Budget*`; three alarms.

### Why DC-048 and DC-058 stay working

* The ledger is an option of the governor (`{ ledger }`), as `plan` was in DC-058. Without it, `reserve` and `settle` run exactly the old code:
  the 67 existing `usage-db` tests pass unchanged (run before and after).
* `settle(ticket, actual, delivered)` still takes a boolean; `'unknown'` is new and, without a ledger, behaves as `false`.
* The routes keep their error envelope; no contract, schema or `api.yaml` change (`contracts:check`, `compat:check` pass).
* One small change inside DC-048 settle: the token corrections now touch the global row before the owner row, the order `reserve` uses,
  so a settle and a reserve cannot wait on each other.

### Migration plan

Expand-only: new tables and two SQL functions, nothing altered. Deploy order: apply 017 first, then the API and the worker (both read the
new tables), then schedule `jobs:budget:reconcile`. Rollback: deploy the previous API; the new tables are simply unused (the old code never reads them).

## Status

**Built and tested on PostgreSQL 16 (two independent connection pools as two replicas).** Not closable by itself:
every price, ceiling and bound is an ASSUMED starting value (owner decisions below).

## What was built

### Changed files

| Path | Change |
|---|---|
| `db/migrations/017_dc065_budget_ledger.sql` | new: period functions, `budget_policy`, `budget_period_owner/global`, `budget_rate_owner`, `budget_reservation`, `budget_spend` |
| `apps/api/src/modules/usage/budget-policy.ts` | new: versioned policy, ASSUMED defaults, merge and validation, `describePolicy` |
| `apps/api/src/modules/usage/ledger.ts` | new: begin / take / hold / finish, estimates, stable operation ids |
| `apps/api/src/modules/usage/ledger-report.ts` | new: status, check (exposure, stale), verify (counters equal entries) |
| `apps/api/src/modules/usage/governor.ts` | ledger step in `reserve`; `settle` closes once and accepts `'unknown'`; `reconcile`; refusal mapping; `admit` fails closed |
| `commands/route.ts`, `transcription/route.ts`, `jobs/worker.ts` | timeout settles as `'unknown'`; worker uses a per-attempt operation id |
| `server.ts`, `jobs/classification-worker.ts`, `jobs/budget-reconcile.ts` | wire the ledger; new reconcile job |
| `data/owner-migration.ts`, `tests/deletion-db/schema-classification.test.mjs` | new tables classified (DC-046, DC-040) |
| `scripts/contracts/test-db.mjs`, `infra/observability/alarms.json`, `package.json`, `vitest.budget-db.config.ts` | migration list, 3 alarms, scripts |
| `tests/budget-db/*.test.mjs` | 57 new tests |
| `docs/runbooks/budget-ledger.md`, `docs/architecture/budget-ledger.md`, `plan-metering.md`, `privacy-and-provider-limits.md` | operator and architecture docs |

## Acceptance evidence

| Requirement | Test (`tests/budget-db`) |
|---|---|
| Concurrent requests cannot overspend | `ledger`: "money: 60 parallel reservations on two replicas admit exactly what the owner day ceiling pays for" (5 of 60); month money (3 of 30); tokens (4 of 40); count (4 of 24); global money across 10 owners (7 of 50); one operation in flight (1 of 20); request window (3 of 20); `verifyLedger` = 0 mismatches after each |
| Multiple devices share limits | `routes`: alternating two replicas draw on one money ceiling; request window shared (3 per minute over two replicas); second request on another replica refused while the first is in the provider call |
| Timeout retries cannot duplicate charges | `ledger`: same operation id 12 times in parallel is admitted once; replayed commit writes nothing; `unknown` keeps money reserved so a timeout loop cannot dodge the ceiling; reconcile on two replicas closes each once. Worker: stable per-attempt id |
| Provider failures retain real costs | `ledger`: failed call releases plan unit, keeps spend entry (6,500 estimated); failed-after-billing counts against the ceiling; `routes`: error and timeout at the route; reconcile keeps the cost |
| Manual capture works when AI is blocked | `routes`: quota exhausted, global stop, window used up, invalid policy, provider down, ledger unreachable: task create and list still 200/201, AI refuses, no provider call |
| Free core: zero provider calls | `free-core`: 10,000 Free creates over two replicas (0 jobs, 0 ledger, 0 metering, 0 provider calls); 1,000,000 task rows at SQL level (same zeros); import-graph test of the write path; control: a paid account does queue jobs and the worker does enter the ledger |
| Stable codes, reset times | `routes`: 429 `QUOTA_EXHAUSTED` with `reset_at` = next UTC midnight and `Retry-After`; 503 global stop with `reset_at`; 422 oversized; 429 `RATE_LIMITED` |
| Metrics | `ledger`: all `Budget*` metrics emitted, no owner id in any line; `checkBudget` gauges |
| One period definition | `ledger`: SQL functions equal the DC-048 window and DC-058 month, year boundary and UTC offset cases |
| Policy | `ledger`: table row changes a ceiling, version stored, future row ignored, invalid row fails closed, typo rejected naming the path only |

### How the Free-core claim scales (a million writes)

* Measured: 10,000 HTTP writes (about 58 s for the whole file with the 1,000,000-row test) and 1,000,000 rows at SQL level, all with zero jobs, zero ledger and metering rows, zero provider calls.
* Argument: a Free write runs `createTask`, then the injected `autoClassify`, which calls `refusalFor` first and returns for an account without paid
  entitlement. The import graph of that path contains no usage, command, transcription or provider module, and the ledger is entered only by
  `UsageGovernor.reserve`, whose three callers sit behind the paid gates. So the provider-call count is a constant 0 per write, independent of N.
  Cost per write is one database transaction plus one entitlement read. Total scales linearly in N and never in provider spend.
* Not measured: wall time or database load at one million HTTP writes.

## Mutation checks (code broken on purpose, budget `ledger` + `routes` suites, then restored)

| Broken | Tests failed |
|---|---|
| owner day money check removed | 8 |
| duplicate operation id not refused | 4 |
| failed call cost dropped from spend | 13 |
| timeout releases the reserved money | 2 |
| request window unchecked | 37 |
| replay guard in `settle` removed | 2 |
| `finish` once-only `WHERE state IN (...)` removed | 0 (caught by the guard in `settle` above; the two guards are redundant on purpose) |

## Checks run (PostgreSQL 16 in a throwaway docker container on 127.0.0.1, Node 24.21.0, Windows)

| Command | Result |
|---|---|
| `lint`, `typecheck`, `build` | pass |
| `test:startup` | 6 passed |
| `test:compat` / `compat:check` / `contracts:check` | 27 passed / pass (35 operations, 8 migrations added since freeze) / pass |
| `test:contracts` | 56 passed |
| `security:scan` | 0 findings |
| `npm test` | 958 passed, 3 skipped |
| `test:usage:db` 67, `entitlements` 55, `referral` 29, `redemption` 65, `compat` 7, `deletion` 19, `scale` 24, `jobs` 31, `commands` 17, `identity` 35, `profile` 13, `consent` 9, `security` 5, `revenue` 21, `tasks` 12, `availability` 6, `planner` 7, `apply` 21, `schedule` 7, `classification` 23 | all pass |
| `test:contracts:db` | 39 checks pass |
| `test:budget:db` | 57 passed |
| `db:migrate`, `db:seed`, `test:integration` | pass, pass, 319 passed |

Not run: `test:e2e` (browser), mobile checks, `test:planner-race:db`. No web or mobile code changed. `docs/evidence/dc002/database.json` was restored after the DB runs.

## Review fixes (reviewer C)

1. **Default ceilings now cover the plans they meter.** Before: at the worst-case estimate the classification worker books (it
   settles without a provider usage report), a Pro subscriber was refused after 177 of 300 jobs and Pro Plus after 533 of 1,000
   (`owner_money_month`); one day with all defaults stopped at 88 (`owner_money_day`). Now Pro is 9,000,000 / 1,700,000 tokens,
   Pro Plus 30,000,000 / 5,700,000, and the owner day 5,500,000 (derivations in `budget-policy.ts` and the runbook).
   `tests/budget-db/defaults.test.mjs` recomputes the worst case from the shipped plan, usage and price defaults and fails if a
   ceiling is below it, and runs all 300 (Pro) and 1,000 (Pro Plus) jobs end to end: the next one is refused by the plan, not
   the budget. With every default, a day is stopped by the DC-048 token count (111 classifications), not by money.
2. **Month counters per payer class.** `budget_period_owner` has a `payer` column in its key (`all` for day rows, the class for
   month rows; a CHECK ties them). Before: one shared month row, checked against the current payer's ceiling, so plan use spent
   the wallet ceiling (a Pro user who bought 100 units could use 29). Now all 100 are usable (test). `verifyLedger`, the owner
   move keys and the text-column test follow the new column.
3. **CI runs `test:budget:db`** (it was not in `ci.yml`).
4. **A crashed command or voice request no longer locks the person out.** New `reconcile.foregroundReservedMaxAgeSeconds`
   (120, at least 60). When the one in-flight slot is the only obstacle, `reserve` closes that person's foreground reservations
   older than that (worst-case cost kept, units released) and tries once more. Before, the person got 429 until the reconcile job
   ran, or until midnight UTC without it. Other people's rows and background rows are left to the job (tests).
5. **Finished request and quota windows are purged.** `purgeExpired` deletes `budget_rate_owner`, `usage_quota_owner` and
   `usage_quota_global` windows 24 hours after they end, in bounded batches, using new `window_start` indexes (migration 017).
   The DC-048 tables had the same gap.

Also: the manifest entry no longer says the branch is unpushed. Migration 017 changed in place (not on `main`): a local database
that applied the earlier version needs to be recreated. Not changed: reconcile still adds closed cost to the current spend-spike
window (a large backlog could trip provider protection), and the wallet ceiling still waits for pack sizes (DC-067).

Checks for these fixes (PostgreSQL 16 on 127.0.0.1, Node 22 with `--engine-strict=false`): `lint`, `typecheck`, `build`,
`contracts:check`, `compat:check`, `security:scan` (0), `npm test` (958 passed, 3 skipped), `test:budget:db` (67, twice),
`test:usage:db` (67), `test:scale:db` (24), `test:deletion:db` (19), `test:jobs:db` (31), `test:commands:db` (17),
`test:entitlements:db` (55), `test:redemption:db` (65), `test:security:db` (5), `test:contracts:db` (39), `test:integration` (319).

## Limits and assumptions

* All prices (`pricing.ts`) and every ceiling are ASSUMED. Money figures are assumptions, not invoices.
* Request windows are fixed windows; the rolling in-memory limit stays as the first line. A retry inside one command request counts as another window hit.
* No public `Idempotency-Key` on the paid HTTP routes (contract change, not in this ticket). A client retry is a new operation; the customer is charged only if it delivers; provider cost of timed-out calls stays reserved and counts toward ceilings. Job attempts use stable ids.
* `unknown` money is held at the worst case, then charged at the estimate on reconcile unless a provider report is passed to `reconcile({ operationId, actual })`. No automatic provider usage import exists.
* Reconcile and the exposure check need a scheduler (not configured here).
* `reconcile` prices at the current price book, not the stored `price_version`.
* Monthly windows follow the calendar month (DC-058); billing-anniversary periods belong to DC-066.
* The DC-048 and DC-058 numbers still come from env, not from the policy table.

## Owner decisions still open (ASSUMED until decided)

1. Approved provider prices and currency (replace `pricing.ts`).
2. Money ceilings: per owner day and month by payer, provider-wide day (defaults in the runbook).
3. Monthly token ceilings by payer class.
4. Per-request bounds: Section 20.2 proposes 500 output tokens; the code uses 800 (commands) and 1,500 (classification).
5. Operation-in-flight limits (1 per owner; 200 global) and reconcile ages (900 s, 3,600 s).
6. Whether to expose a client `Idempotency-Key` on the paid routes (contract change).
7. Alert percent (80) and the exposure alarm threshold (50 USD).

## Follow-ups

* Scheduler for `jobs:budget:reconcile` (5 min) and `--verify` (daily); alarm wiring in the real environment.
* Move `USAGE_*` and `PLAN_*` into the policy table; organization budgets (Section 20.4); wallet product (DC-067); billing-anniversary periods (DC-066).
* Migration number may need to move if #87 or #88 merge first.
