# Budget ledger (DC-065)

One ledger admits or refuses every paid provider request: typed commands, voice, automatic classification.
Code: `apps/api/src/modules/usage/ledger.ts` (ledger), `budget-policy.ts` (policy), `governor.ts` (reserve, settle, reconcile),
`ledger-report.ts` (status, check, verify), `apps/api/src/jobs/budget-reconcile.ts` (job). Migration
`db/migrations/017_dc065_budget_ledger.sql`. Section 20.2 of the execution blueprint is the specification.

**Every number on this page is an ASSUMED starting value.** The price book (`pricing.ts`) is a placeholder, not a vendor
price, so every money figure is an assumption too. The owner must approve the unit economics before any value is used
for a decision. Nothing here is approved.

## What the ledger decides

All of these are checked in ONE database transaction, together with the DC-048 daily counts and the DC-058 plan allowance.
If any one refuses, the transaction rolls back to a savepoint and nothing is used.

| Order | Check | Counter (table) | Refusal reason |
|---|---|---|---|
| 1 | Policy in force, per-request bounds | `budget_policy` | `request_too_large`, `policy_invalid` |
| 2 | Operation id not seen before | `budget_reservation` (primary key) | `duplicate_operation` |
| 3 | DC-048 provider protection, call spike, daily counts | `usage_quota_*` | `owner_*` / `global_*` daily (DC-048) |
| 4 | DC-058 plan allowance or wallet | `plan_usage`, `usage_wallets` | `free_plan`, `plan_allowance`, `wallet_empty` |
| 5 | Request windows (minute, day) per route | `budget_rate_owner` | `owner_rate_minute`, `owner_rate_day` |
| 6 | Money per owner per day, one foreground operation in flight | `budget_period_owner` (day) | `owner_money_day`, `owner_open_operations` |
| 7 | Money and tokens per owner per month, by payer: one month row per payer class (`payer`), so each class's ceiling counts only what that class paid for | `budget_period_owner` (month) | `owner_money_month`, `owner_tokens_month` |
| 8 | Provider-wide money per day, operations in flight | `budget_period_global` (day) | `global_money_day`, `global_open_operations` |

Each counter step is one conditional upsert (`reserved + spent + n <= ceiling`). Concurrent requests on any number of
replicas queue on the row lock, so they cannot pass a ceiling. Nothing is counted in process memory.

**Reserve** takes the worst case: bounded input and output tokens, or measured audio seconds, at the dated price.
**Commit** (`UsageGovernor.settle`) closes the reservation exactly once: one append-only `budget_spend` entry, reserved money
becomes spent money. A repeat commit writes nothing.
**Reconcile** closes what a crash or a timeout left open.

| Provider outcome | Reservation state | Customer units (DC-058) | Money |
|---|---|---|---|
| Answer returned | `committed` | stay used | spent at the provider's reported usage (or the estimate, marked `estimated`) |
| Error or no output | `failed` | released | spent: the incurred cost is kept |
| Timeout (status unknown) | `unknown` | released at once | stays RESERVED at the worst case until reconcile; no usage row yet |
| Process died before commit | `reserved` (left open) | held until reconcile | reserved until reconcile |
| Closed by reconcile | `reconciled` | released | spent at the estimate (or the provider's report), marked accordingly |

A credit refund to the customer never erases provider spend, and a retry loop cannot dodge a ceiling, because failed and
unknown calls keep counting against the money ceilings.

## Periods and resets

One definition, in SQL (`budget_period_start(kind)`, `budget_period_end(kind)`), UTC, database clock:

* `day` equals the DC-048 daily window and resets at 00:00 UTC.
* `month` equals the DC-058 plan period (calendar month, UTC).
* Request windows are fixed windows of 60 s and 86,400 s from the database clock.

A refusal carries the reset time: `reset_at` in the error envelope and `Retry-After` (seconds). Paid monthly windows that
follow billing anniversaries (annual plans) belong to DC-066; the ledger reads the period from the SQL function, so DC-066
changes one place.

## Refusals and error codes

No new error code, no new field. `reason` is stable and appears in metrics and logs; clients see the code and `reset_at`.

| Reason | HTTP | `error.code` | `reset_at` / `Retry-After` |
|---|---|---|---|
| `owner_money_day` | 429 | `QUOTA_EXHAUSTED` | next 00:00 UTC |
| `owner_money_month`, `owner_tokens_month` | 429 | `QUOTA_EXHAUSTED` | next month start (UTC) |
| `owner_rate_minute`, `owner_rate_day` | 429 | `RATE_LIMITED` | end of the window |
| `owner_open_operations` | 429 | `RATE_LIMITED` | `Retry-After: 5` |
| `global_money_day` | 503 | `PROVIDER_UNAVAILABLE` | next 00:00 UTC |
| `global_open_operations` | 503 | `PROVIDER_UNAVAILABLE` | `Retry-After: 5` |
| `request_too_large` | 422 | `VALIDATION_ERROR` | none (split the request) |
| `duplicate_operation` | 409 | `IDEMPOTENCY_KEY_REUSED` | none |
| `policy_invalid`, ledger or database unavailable | 503 | `PROVIDER_UNAVAILABLE` | none |

Every message says that adding and planning tasks by hand still works.

## Fail closed, for AI only

If the ledger cannot decide (database error, missing table, invalid policy row) the paid route answers
`503 PROVIDER_UNAVAILABLE` **before** any provider call. Task, list and sync routes never read the ledger, so manual
capture keeps working. Tests: `tests/budget-db/routes.test.mjs` ("manual capture works when AI is blocked").

## Policy values (ASSUMED, not approved)

Defaults live in `budget-policy.ts` (`DEFAULT_BUDGET_POLICY`). Money is micro-USD (1,000,000 = 1 USD) at the assumed prices.

| Key | Default | Meaning |
|---|---|---|
| `request.command.maxInputTokens` / `maxOutputTokens` | 3,000 / 800 | Section 20.2 proposes 3,000 / 500. The commands route already asks for 800, so 800 is the start. **Owner decision.** |
| `request.classification.maxInputTokens` / `maxOutputTokens` | 3,000 / 1,500 | The worker's own estimate. |
| `request.voice.maxAudioSeconds` | 30 | Section 20.2: 30 s per recording. |
| `owner.moneyMicrosPerDay` | 5,500,000 (5.50 USD) | Any payer, per owner per UTC day (the day row, `payer` = `all`). Above anything the DC-048 daily counts allow: 500,000 tokens all priced as output plus 1,800 audio seconds = 5,180,000. |
| `owner.openOperations` | 1 | Foreground paid operations in flight per owner (Section 20.2). |
| `owner.perClass.pro` | 9,000,000 USD-micros / 1,700,000 tokens per month | Pro subscription. Covers the whole allowance at the worst case: 300 jobs x 22,500 + 3,600 s x 100 = 7,110,000; 300 x 4,500 = 1,350,000 tokens. |
| `owner.perClass.pro_plus` | 30,000,000 / 5,700,000 per month | Pro Plus subscription. 1,000 x 22,500 + 10,800 x 100 = 23,580,000; 4,500,000 tokens. |
| `owner.perClass.wallet` | 4,000,000 / 1,200,000 per month | Bought units (DC-067 will supply the product). Counted on its own row, so plan use never spends it. Size it against the largest pack once packs are decided. |
| `owner.perClass.funded` | 6,000,000 / 2,000,000 per month | Funded test accounts (allow-list). |
| `owner.rate.command` | 10 per minute, 500 per day | Follows `COMMANDS_PER_MINUTE` / `COMMANDS_PER_DAY`. |
| `owner.rate.voice` | 6 per minute, 300 per day | Follows `TRANSCRIPTIONS_PER_MINUTE` / `TRANSCRIPTIONS_PER_DAY`. |
| `global.moneyMicrosPerDay` | 1,500,000,000 (1,500 USD) | Above the DC-048 spend alert (`USAGE_SPEND_ALERT_MICROS_PER_DAY`, 1,000 USD). |
| `global.openOperations` | 200 | Provider calls in flight, all replicas. |
| `alertPercent` | 80 | A reservation that leaves a ceiling this full raises `BudgetNearCeiling`. |
| `reconcile.reservedMaxAgeSeconds` | 900 | An open reservation older than this is a crash leftover (a provider call is capped at 20 s). |
| `reconcile.foregroundReservedMaxAgeSeconds` | 120 (at least 60) | The same for command and voice requests, which hold the person's one in-flight slot. `reserve` itself closes that person's stale foreground rows when the slot is the only obstacle, so a crash does not lock them out until the job runs. |
| `reconcile.unknownHoldSeconds` | 3,600 | A timed-out call keeps its money reserved at least this long. |

Free accounts have no class: they are refused by the DC-058 plan step (`free_plan`) before any money is reserved. The
subsidized AI/audio budget is **zero**.

The DC-048 daily counts (`USAGE_*`) and the DC-058 monthly allowances (`PLAN_*`) stay where they are. They are enforced in the
same transaction and use the same periods; `describePolicy` (in `budget-policy.ts`) prints all three side by side.

### Changing a ceiling

Add a row; never edit one. The newest row whose `effective_from` has passed wins, and it is a **partial** document merged over
the built-in defaults. Every reservation stores the version that admitted it (`budget_reservation.policy_version`, 0 = built-in).

```sql
INSERT INTO budget_policy(version, note, approved, doc) VALUES
  (1, 'Owner approval 2027-01-05: lower the daily per-owner money ceiling', true,
   '{"owner": {"moneyMicrosPerDay": 1500000}}');
```

* Unknown keys, negatives, fractions and non-numbers make the row **invalid**; the ledger then refuses every paid request
  (`policy_invalid`, 503) until a newer valid row is added. That is deliberate: a typo must not silently keep an old ceiling.
  Check a new row on staging first.
* Set `approved = true` only when the owner has approved the numbers. `approved = false` rows are assumptions.
* To roll back, add a new version with the old numbers.
* The change applies at the next reservation on every replica. No restart.
* Increase a ceiling only with the owner's written approval of the unit economics (Section 20.2: "no production product may
  silently use illustrative values").

## Reconcile job

```
npm run jobs:budget:reconcile            # every 5 minutes, from a scheduler
npm run jobs:budget:reconcile -- --verify   # once a day: also checks that counters equal the ledger entries
```

It needs `DATABASE_URL` (and the same `USAGE_*` / `PLAN_*` settings as the API). It never calls a provider and reads no task
text. It is safe to run on several hosts at once and to repeat. For each open reservation older than the policy age it:

1. closes the reservation (`reconciled`) and appends the spend entry at the reserved estimate (`estimated`);
2. writes the DC-048 metering rows, so the spend report and `SpendOverBudget` see the cost;
3. releases the customer's plan or wallet units (if still held) and the operation slot;
4. emits the exposure gauges.

To close one operation with the provider's own usage report: `UsageGovernor.reconcile({ operationId, actual })`.

A slot leaked by a crashed command or voice request heals without the job: once the request is older than
`foregroundReservedMaxAgeSeconds`, that person's next request closes it (at the worst-case estimate, cost kept) and goes ahead.
If the job stops, the money of crashed and timed-out requests stays reserved and background (classification) reservations stay
open. The `budget-stale-reservations` alarm fires after 15 minutes. Nothing in this repository schedules the job: deploy must.

## Metrics and alarms

Emitted as DC-047 log lines with CloudWatch metrics. No owner id, text or audio is ever written.

| Metric | When |
|---|---|
| `BudgetAdmitted` | a reservation was taken |
| `BudgetRefused`, `BudgetRefused_<reason>` | a request was refused (any layer); `<reason>` is the stable reason above, or `provider_protection`, `owner_daily_<unit>`, `global_daily_<unit>`, `free_plan`, `plan_allowance`, `wallet_empty` |
| `BudgetCommitted`, `BudgetFailed`, `BudgetUnknown`, `BudgetReconciled` | the reservation closed (or was held) |
| `BudgetReleased` | customer units were released (failed, unknown or reconciled) |
| `BudgetSpendMicros` | micro-USD spent by the closed reservation |
| `BudgetNearCeiling` | a reservation left an owner or global ceiling at or above `alertPercent` |
| `BudgetOpenExposureMicros` | worst-case cost still reserved by open reservations (the check job) |
| `BudgetStaleReservations` | open reservations older than `reservedMaxAgeSeconds` (the check job) |
| `BudgetLedgerMismatches` | counters differ from the entries (`--verify`) |

Alarms (`infra/observability/alarms.json`): `budget-near-ceiling`, `budget-open-exposure` (above 50 USD, assumed prices),
`budget-stale-reservations`. The existing `spend-over-budget` alarm reads the same spend through `usage_events`. The ceilings
are enforced at reserve time whether or not anybody reads an alert.

## Operating checks

```sql
-- today's global position (micro-USD)
SELECT kind, reserved_micros, spent_micros, open_operations FROM budget_period_global ORDER BY period_start DESC LIMIT 3;
-- open exposure and the oldest open reservation
SELECT state, count(*), sum(est_micros) AS micros, min(created_at) FROM budget_reservation WHERE state IN ('reserved','unknown') GROUP BY state;
-- the policy in force
SELECT version, effective_from, approved, note FROM budget_policy WHERE effective_from <= now() ORDER BY version DESC LIMIT 1;
```

## Free core never reaches the ledger

Tasks, lists, sync and manual and deterministic planning never read or write any ledger, quota or metering table, and never
call a provider. A Free account is refused by the plan step before money is reserved. Proofs (`tests/budget-db/free-core.test.mjs`):
10,000 Free task writes over two replicas, 1,000,000 task rows at the database level, and an import-graph test of the write path.

## Known limits

* Request windows are fixed windows, not rolling ones, so a burst can touch two windows. The in-memory rolling limit of DC-029
  stays as the first line. `npm run jobs:retention` deletes finished windows (here and in the DC-048 `usage_quota_*` tables)
  24 hours after they end, in bounded batches.
* The money ceilings use assumed prices. A real price book (`pricing.ts`, a new dated entry) changes estimates and spend, not the structure.
* A client that retries after its own timeout sends a new request: it is a new operation, charged to the ceilings, and the customer
  is charged only if it delivers. A client-supplied idempotency key on the paid HTTP routes is a contract change and is not part of
  DC-065. The job worker uses a stable operation id per job attempt.
* Organization budgets and funding contexts (Section 20.4) and top-up wallet purchases (DC-067) are later tickets; the `wallet` class is ready for them.
* Migration number: this migration is `017`. `015` (DC-069) and `016` (DC-070) are taken by open pull requests. If merge order
  changes, rename the file and update the list in `scripts/contracts/test-db.mjs`; nothing else refers to the number.
