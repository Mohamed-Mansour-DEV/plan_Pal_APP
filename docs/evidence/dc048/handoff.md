# DC-048 — Measured unit economics and distributed budgets

Owner: B. Reviewer: A. Specification: Plan-Pal-Execution-Blueprint.md, DC-048.

```text
Ticket and specification version: DC-048, Execution Blueprint
Single final outcome: Resource consumption is bounded by user quotas and visible monetary assumptions.
Repository, base commit and branch: Project-SENG/plan_Pal_APP, base 55d017ed742b6315dcbc342e5faa6cf958605617 (origin/main), branch arda-dc-048
Tested code commit: the review-fix commit on top of 64486d0 (tested as a working tree before it was committed; see verification.json "tested" and "reviewFix")
Upstream versions: DC-029 limits and error codes, DC-041 consent gate, DC-045 queue, DC-046 owner move, DC-047 alarms: unchanged in behavior; additions only
Changed paths and migrations: verification.json "changed"; migration db/migrations/008_dc048_usage_quotas.sql
```

**Money figures are assumptions.** Every price in this ticket is an ASSUMED placeholder, not a vendor price. Every cost figure is computed from those placeholders and from guessed usage. The only measured values are the database overhead numbers in `overhead-measurement.json`.

## What was built

* **Shared quotas (PostgreSQL).** `usage_quota_owner` and `usage_quota_global` hold fixed-window counters (UTC day) for AI jobs, tokens and audio seconds. A reservation is one conditional `INSERT ... ON CONFLICT DO UPDATE ... WHERE used + n <= limit`: check and reserve are one atomic statement. No counter lives in process memory, so any number of API replicas and workers share one quota. Window starts come from the database clock. One transaction reserves the global call bucket, the global day counters and the owner day counters; any refusal rolls all of it back (savepoint), so a refused request uses nothing.
* **Wiring (`apps/api/src/modules/usage/governor.ts`).** Command preview reserves right before every provider attempt (a retry reserves again). Voice reserves right before the single provider request, using the audio seconds measured from the WAV bytes. The classification worker reserves right before `extractEvidence`. The provider is never called when the reservation is refused. Without a governor (tests, tools) behavior is unchanged; `server.ts` and the worker always create one.
* **Refusals use the existing error contract.** Owner over quota: `429 QUOTA_EXHAUSTED` with `Retry-After`. System capacity or provider protection: `503 PROVIDER_UNAVAILABLE` with `Retry-After`. Classification jobs: owner over quota cancels the job (the task keeps manual priority); capacity or protection queues the job again with the normal DC-045 bounded back-off (it consumes an attempt, so it ends as a failed job after `max_attempts`). The in-memory per-minute throttles from DC-029 stay as they were.
* **Metering (`usage_events`).** One row per billable unit: owner, feature, unit (`ai_job`, `input_token`, `output_token`, `audio_second`), quantity, `basis` (`reported` or `estimated`), provider, model, price version, cost, time. No text, audio, title or any content. Label columns have CHECK patterns, so free text cannot be stored. After a command call the provider's own token counts replace the reserved estimate (`reported`). Classification does not expose provider token counts, so its tokens are recorded as `estimated` (fixed upper bounds, 3000 input and 1500 output).
* **Dated pricing (`pricing.ts`).** A versioned price book (`assumed-2026-12-01`): provider, model, unit, price, currency, effective date, source note. Rows keep the price version that priced them. To change a price add a new entry with a later `effectiveFrom`; never edit one that already priced rows.
* **Provider protection.** A global call bucket and a global cost bucket (default 60 s window). When calls pass the threshold, `provider_protection` is tripped for a cool-down: new provider calls are refused until it ends and the window has rolled. When recorded cost passes its threshold the same switch trips. A trip is counted and alerted once (`ProviderProtectionTrips`, `provider_protection` log line); alarm `provider-protection` is in `infra/observability/alarms.json`.
* **Cost dashboard and spend alert.** `npm run usage:report` prints spend per UTC day, model and unit. `npm run usage:alerts` exits 1 and writes the `SpendOverBudget` metric line when today's recorded spend passes `USAGE_SPEND_ALERT_MICROS_PER_DAY`, or when protection is on; alarm `spend-over-budget` watches that metric. Run it from a scheduler.
* **Cost model.** `npm run cost:model` writes `cost-model.md`: monthly scenarios at 100k, 1m and 10m accounts with 2%, 5% (base) and 10% paid, plus what the limits bound. Deterministic; tested.
* **Erasure.** `usage_events` and `usage_quota_owner` carry `owner_id` with a cascading foreign key to `user_profiles`; they are classified `erase` in the DC-040 schema test and listed in the DC-046 owner-move tables. `usage_quota_global` and `provider_protection` have no owner column and are classified `exempt`.
* **No cross-user result caching.** No AI path caches or shares a result. Tests: the same text from two owners makes two provider calls and two private drafts; a static guard fails if `cache`, `memoize` or `lru` appears in the AI modules.

## Results (real commands, real output)

See `verification.json`. In short, on PostgreSQL 18.6 in a local throwaway container: `npm run test:usage:db` 34 passed (3 files); every other suite listed there passed; lint, typecheck, build and the secret scan are clean. Key proofs:

* Two independent connection pools (two replicas) race 40 reservations against a limit of 5 AI jobs: exactly 5 succeed. Same for tokens, audio seconds and the global budget.
* Through the HTTP routes, 24 sequential command requests alternating between two app instances against a limit of 4: 4 are `200`, 20 are `429 QUOTA_EXHAUSTED`, and the provider saw exactly 4 requests. Voice past the audio quota: `429`, provider not called.
* Spike: the call after the threshold trips protection, later calls (from either replica) get `503` and never reach the provider, exactly one alert line is written, and calls are admitted again once the cool-down and window have passed. The cool-down expiry has a real-wait test (2 s). The window rolling over is **simulated** (the test deletes the bucket row); the test does not wait for a real window.
* Metering rows hold only the columns above; the test searches every usage table for words from a command text and finds none.

**Measured overhead** (`overhead-measurement.json`, local Docker PostgreSQL on a Windows laptop, pool of 5, not production): sequential reserve about 7 ms median (p95 9 ms), reserve plus settle about 13 ms median (p95 16 ms); 16 parallel workers reached about 174 reserve-plus-settle round trips per second. These say nothing about production hardware.

## Cost model result (ASSUMED inputs)

Placeholder prices per 1,000,000 units: input tokens 2.5, output tokens 10, audio seconds 100 (USD, all ASSUMED). Usage of one paid account per month (ASSUMED): 120 commands, 40 voice captures of 8 s, 300 classification jobs, which is about 1.0M input tokens, 0.24M output tokens and 320 audio seconds, about $4.95. Free accounts are assumed to use no AI.

| accounts | 5% paid (base) | demand per month (ASSUMED) |
|---:|---:|---:|
| 100,000 | 5,000 | $24,760 |
| 1,000,000 | 50,000 | $247,600 |
| 10,000,000 | 500,000 | $2,476,000 |

The default global limits cap the whole system at about $47,608 per 30 days at the same placeholder prices. So the base case at 100k accounts fits, and 1m and 10m accounts exceed the cap: users would be refused with `503` until the owner raises the global limits on purpose. All rows and sensitivity cases are in `cost-model.md`.

## Limits

* All prices are placeholders; every cost, scenario and spend alert is only as good as them.
* The default quotas, the spike thresholds and the spend threshold are starting values, not approved paid quotas (those need the owner-approved unit economics, DC-065).
* The windows are fixed (tumbling), not sliding: up to twice a threshold can pass around a window edge.
* The global counters are single rows, so every provider call takes the same row lock for a few milliseconds. Measured on a laptop: about 174 round trips per second. That is far above what 20-second provider calls allow per API pool, but it is a ceiling to re-measure on real hardware before 1m+ accounts.
* Classification token counts are estimates (the adapter does not expose provider usage), and the adapter's own internal retry is not metered separately. Voice transcription is metered by measured audio seconds, with no token figure.
* A reservation is settled in a `finally` on every provider path (classification worker, command preview, voice): when the provider call throws, the reserved estimate is recorded (`estimated`) and counted once. A reservation is released only by settling it. If a process dies between reserve and settle, the reservation stays counted for the rest of the window (it errs on the side of too much use) and no usage row is written for that call.
* `usage_events` grows without a retention rule. It holds no content, only counts, price version and cost. The owner must decide a retention window and wire it into the DC-046 retention job later.
* A request refused by the global call bucket or by protection is not counted as a call.
* The metering write happens after the provider answers; if it fails the failure is logged (code only) and the user's request still succeeds.
* The spend dashboard is a script, not a screen: there is no admin role in the product yet, so no HTTP endpoint was added.
* Not run here: `npm run test:e2e` (browser suites; no web code changed) and the mobile checks (no mobile code touched).

## Owner actions (not done, not claimed)

1. Replace the placeholder prices in `apps/api/src/modules/usage/pricing.ts` with the provider's current published prices and the contract currency (add a new dated entry and version; do not edit the old one). Re-run `npm run cost:model` and `npm run measure:dc048`.
2. Confirm the usage-per-account and paid-share assumptions in `scripts/cost/cost-model.mjs` against real behavior; approve the quotas (DC-065) and set the `USAGE_*` variables (see `.env.example`).
3. Deliver the new alarms (`provider-protection`, `spend-over-budget`) to a real paging target, and schedule `npm run usage:alerts`. Alert delivery was not exercised here beyond the metric line and the local alarm rules.
4. A funded live run with a real provider key was not performed. No provider call was made in this work.
5. Public publication (PR, merge, deploy) remains an owner action. Apply migration 008 before deploying code that reads it.
