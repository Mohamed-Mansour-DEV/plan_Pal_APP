# Budget ledger architecture (DC-065)

Operators: `docs/runbooks/budget-ledger.md`. Evidence: `docs/evidence/dc065/handoff.md`.

## Principle

One PostgreSQL transaction decides every paid provider request. The provider is called only after the transaction commits with
a reservation, and the reservation is closed exactly once afterwards. Free core (tasks, lists, sync, manual and deterministic
planning) is outside this path and never touches it.

```
route / worker
   |  UsageGovernor.reserve(request, operationId?)
   v
 one transaction, one savepoint
   1  budget_policy         policy version in force; per-request bounds
   2  budget_reservation    INSERT ... ON CONFLICT DO NOTHING  (operation id = idempotency key)
   3  usage_quota_*         DC-048 daily counts and provider protection
   4  plan_usage / wallets  DC-058 plan allowance or bought units
   5  budget_rate_owner     request windows (minute, day)
   6  budget_period_owner   day: money + operations in flight
   7  budget_period_owner   month: money + tokens, by payer class
   8  budget_period_global  day: provider-wide money + operations in flight
   any refusal -> ROLLBACK TO SAVEPOINT: nothing is used, no row is left behind
   v
 provider call (only if admitted)
   v
 UsageGovernor.settle(ticket, actual, delivered | 'unknown')      = commit
   lock reservation row -> append budget_spend (unique operation id) -> reserved money becomes spent money
   -> DC-048 usage_events + token correction -> DC-058 release on failure -> metrics
 UsageGovernor.reconcile()                                           = reaper
   closes 'reserved' rows older than the policy age and 'unknown' rows after the hold
```

Locks are taken in one order everywhere (reservation row, DC-048 global then owner, plan, ledger owner day, owner month, global day), so
reserve, settle and reconcile cannot deadlock with each other. DC-048's own settle took owner before global; it now takes global first,
the order `reserve` uses.

## Data model (migration 017)

| Table | Owner column | Purpose | Erasure (DC-040) | Owner move (DC-046) |
|---|---|---|---|---|
| `budget_policy` | none | versioned partial policy documents | exempt | not moved |
| `budget_period_owner` | `owner_id` | money, tokens and operations in flight per owner, kind (`day`, `month`) and period | erase | moved |
| `budget_period_global` | none | the same per UTC day for the whole system | exempt | not moved |
| `budget_rate_owner` | `owner_id` | request windows per owner and route | erase | moved |
| `budget_reservation` | `owner_id` | one row per paid request; primary key = operation id | erase | moved |
| `budget_spend` | `owner_id` | one append-only entry per closed operation (unique operation id) | erase | moved (after reservations) |

SQL functions `budget_period_start(kind)` and `budget_period_end(kind)` are the single definition of a usage period: `day` is the
DC-048 window, `month` is the DC-058 plan period. Tables hold ids, labels and numbers only; every text column has a CHECK on its shape.

Invariant (`verifyLedger`): for every owner and period the counters equal the sum of the spend entries plus the open reservations.

## What is reused and what is new

| Reused unchanged in meaning | Extended | New |
|---|---|---|
| DC-048 daily counters, provider protection, `usage_events`, price book, `SpendOverBudget` | `UsageGovernor.reserve` / `settle` take an operation id and an optional `BudgetLedger`; `settle` accepts `'unknown'`; refusal mapping | policy table and module, ledger module, reconcile, status and verify, reconcile job |
| DC-058 plan allowance, wallets, release on failure | the plan step receives the caller's operation id (was random) | per-owner money and token ceilings, operations in flight, request windows, provider-wide money |
| DC-029 in-memory request limits | kept as the first line; the ledger repeats the windows across replicas | |
