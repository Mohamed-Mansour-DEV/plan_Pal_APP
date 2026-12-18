# DC-046 — Large-data query and routing architecture

Owner: B. Reviewer: A. Specification: Plan-Pal-Execution-Blueprint.md (DC-046, Sections 16.2–16.4).

```text
Ticket and specification version: DC-046, Execution Blueprint (Section 17)
Single final outcome: The data access layer has measured indexed behavior and a rehearsed expansion path for the target retention model.
Repository, base commit and branch: Project-SENG/plan_Pal_APP, base cd729ad58d662ba63ea3eadd9687683149b1994e (origin/main), branch arda-dc-046
Tested code commit: 5b912ce607d03d99ca0674c1c44e8d00bb839b26
Upstream contract/design versions: DC-002 contract unchanged (no API shape, endpoint or cursor change); DC-015/016 planner and schedule behavior unchanged; DC-011 lifecycle unchanged
Changed paths and migrations: verification.json "changed"; migration db/migrations/007_dc046_large_data_access.sql
```

**Target claim: none.** The rehearsal dataset is 2,783,261 tasks (100,000 owners). The model in Blueprint 16.2 is 2 billion rows, so this is about 0.14% of it. Target support stays **UNVERIFIED**.

## What was built

* Migration 007 (additive, idempotent, independent of 004–006): owner-first indexes (`classifications_owner_task`, `classification_inputs_owner_task`, `plan_proposals_owner_created`, `command_drafts_owner_created`), retention indexes, `classification_history_archive`, and a behavior-preserving faster timezone trigger.
* Pool bounds and server-side statement and idle-in-transaction limits (`apps/api/src/data/pool-config.ts`, `PostgresDatabase`), plus `poolState()`. A server-ended session on a checked-out client no longer crashes the process.
* Owner routing library with in-process router, hot-owner pins, consistency tokens and the read-after-write definition (`owner-routing.ts`).
* Bounded retention/archive (`retention.ts`, `npm run jobs:retention`).
* Owner move (shard/partition migration) with verification (`owner-migration.ts`) and a rehearsal at size (`scripts/db/dc046-scale-rehearsal.mjs`).
* Measurement tooling (`dc046-measure.mjs`, dataset seeder, EXPLAIN recorder that captures the real SQL of the real API requests).
* Docs: [architecture](../../architecture/dc046-data-access.md), [runbook](../../runbooks/data-growth-and-migration.md).
* CI: `test:scale:db` and one `jobs:retention` run (uses the existing CI database variable, no new secret).

## Dataset and method

Synthetic only. Skew: 10 whale owners × 100,000 tasks, 200 hot × 5,000, 4,000 mid × 100, 95,790 small × 1–7 (average 27.8 tasks per owner; the model assumes 200). Also 2,783,261 classifications, 2,005,148 history rows, 253,240 schedule blocks, 751,730 availability rows, 72,526 plan proposals, 126,526 jobs. Database 2.9 GB before the new indexes. PostgreSQL 18.6, local, default `shared_buffers` 128 MB, one client, sequential requests through the real API (`app.inject`), warm cache. **This measures per-request cost with no concurrency; it is not throughput.** "Before" = migrations 001–003 on the same data. Raw numbers: `measurements.json`.

Sample sizes: after: whale 10, hot 40, mid 150, small 400 requests per operation (whale plan: 2). Before (each whale request took tens of seconds): whale 3, hot 10, mid 20, small 40. With 3 or 10 samples p95 is effectively the maximum.

## Acceptance criterion → evidence

| Criterion | Evidence |
| --- | --- |
| No global scan per login | **Before:** the login-time classification check (`GET /tasks`, DC-011 `refreshDueForOwner`) read all of `classifications` through its primary key: whale 28–30 s, 2,463,393 buffers, 2,247,954 rows filtered out; `POST /plans` seq-scanned `classifications`; `classification_inputs` was seq-scanned. **After:** across every statement the real requests ran for one owner per tier (whale, hot, mid, small × 9 operations, ~560 statements for the whale first page alone), zero sequential scans on any large table and zero index scans without an index condition (`measurements.json` → `after.plans`). Whale check query: 104 ms, 89,779 buffers: bounded by that owner's own rows, not the table. `tests/scale-db/query-plans.test.mjs` fails if this regresses (mutation run below). |
| Representative p95 recorded | Table below, raw per-request output is not committed (5 MB); regenerate it with `scripts/db/dc046-dataset.mjs`. |
| Hot-owner isolation | Locks are per owner row; a test holds a hot owner's profile lock and another owner's request completes (`query-plans.test.mjs`). A hot owner can be pinned to its own shard without moving anyone else (`data-access.test.ts`), and a 100,000-task whale was moved with verification (below). Pool bounds cap one process at `DB_POOL_MAX` connections (tested: third caller rejected within the timeout). |
| Migration preserves counts/IDs/ownership | Whale (284,188 rows across 16 tables) and a hot owner (14,664 rows) moved to a second database: per-table row counts, key fingerprints (ids) and content fingerprints equal, other owners on the target unchanged, then source purged (`scale-rehearsal.json`: whale copy+verify 13.06 s, purge 3.12 s; hot 0.88 s / 0.14 s). Tests (`owner-routing-move.test.mjs`) also prove: the real paginated API on the target lists the same task ids in the same order; failure before the flip leaves everything unchanged; a trigger that rewrites titles makes verification fail and commits nothing; schema mismatch is refused; writes pause during the move; purge before the flip is refused; a table with `owner_id` that is not covered by the move fails a test. |
| Read-after-write defined | Rules 1–6 in the architecture doc. Tested through the routing interface with real PostgreSQL (write returns a WAL-position token; read after write returns the row from the primary), with a lagging replica bypassed until it proves replay, token ignored after an owner move, writes paused while moving. |
| No target claim from a tiny fixture | See above; the unit-size fixtures only prove behavior (plans' access path, correctness), not performance. Limits section. |

## Measured p95 (ms, single client, local PostgreSQL 18.6)

| Operation | Tier | Before p95 (p50) | After p95 (p50) |
| --- | --- | ---: | ---: |
| `GET /me` (profile load) | whale | 601 (279) | 59 (1.9) |
| | hot / mid / small | 232 / 251 / 371 | 2.3 / 2.0 / 1.6 |
| `GET /tasks` first page (login list) | whale | 7,610 (7,451) | 706 (613) |
| | hot | 686 (481) | 182 (128) |
| | mid / small | 243 / 6.5 | 11.7 / 2.9 |
| `GET /tasks` keyset page from mid-list | whale | 13,142 | 696 |
| | hot / mid / small | 57 / 3.7 / 3.7 | 11.5 / 2.1 / 1.3 |
| `GET /tasks?status=open` | whale / hot | 18,646 / 59 | 704 / 10.6 |
| `GET /tasks?quadrant=Q1` | whale / hot | 22,104 / 188 | 767 / 13.3 |
| `GET /schedule` (one week) | whale / small | 12.4 / 3.5 | 5.1 / 1.8 |
| `GET /availability` (one week) | whale / small | 3.1 / 3.3 | 2.6 / 2.0 |
| `POST /plans` | whale (n=2) | 1,912 | 1,238 |
| | hot / mid / small | 763 / 703 / 1,208 | 74 / 11.6 / 3.7 |

Why whale/hot `GET /tasks` stays high after: `GET /tasks` refreshes up to 100 due classifications per request (DC-011 design) before reading the page, and the seeded whales hold about 1,000 stale rows each, so most of the 600 ms is that bounded refresh work, not paging. Keyset paging itself is index-bounded (26 rows read via `tasks_owner_keyset`). Request failures during measurement are counted in the JSON (`failed`); there were none after the change. **Before** the change, with the new 15 s default statement timeout, whale `GET /tasks` would have failed (19–39 s), so the "before" run used a 120 s timeout.

## Two defects found and fixed by measuring

1. The timezone trigger ran on every `INSERT … ON CONFLICT DO NOTHING` that each request issues (BEFORE INSERT triggers fire before the conflict is detected) and looked up `pg_timezone_names`, about 230 ms per call on this Windows host (p50 profile load 210–300 ms before, 1–2 ms after). Linux cost is likely lower and was not measured.
2. A server-terminated session on a checked-out client would have crashed the API once idle-in-transaction limits are on; `transaction()` now handles the client `error` event (found by the new pool test).

## Commands run → result

All run on the tested commit, logs in `logs/` (paths scrubbed to `<repo>`); see `verification.json`.

| Command | Result |
| --- | --- |
| `npm run lint`, `typecheck`, `build` | pass |
| `npm test` | 737 passed, 3 skipped (40 files; includes `tests/foundation/data-access.test.ts`) |
| `npm run test:integration` | 319 passed |
| `npm run test:scale:db` (new) | 24 passed: query plans 5, retention 4, routing/move/pool 15 (round 1 added 2 open-write tests; see Review round 1) |
| `test:profile:db` 10, `tasks:db` 8, `classification:db` 23, `availability:db` 6, `schedule:db` 7, `planner:db` 7, `apply:db` 21, `commands:db` 17, `planner-race:db` 40, `identity:db` 35 | all pass |
| `test:contracts:db`, `contracts:check`, `test:contracts` (50) | pass (migration list now includes 007) |
| `npm run jobs:retention` on the 2.8M-task database | ran; bounded batches, `truncated: true` while history backlog remains |
| Mutation: comment out `classifications_owner_task` in migration 007 | 3 plan tests failed as intended (`logs/mutation-drop-index.log`); migration restored |

Retention at size (`scale-rehearsal.json`): 20 batches × 1,000 history rows moved in 7.17 s (0.36 s/batch, 1,205,131 rows older than 180 days remained, so a run reported `truncated`); purging 60,000 expired rows in 0.41 s.

`docs/evidence/dc002/database.json` is rewritten by `test:contracts:db`; it was restored and is not part of this change.

## What remains incomplete

* Target scale (Section 16.4 funded 5,000/10,000 RPS tests, realistic concurrency, failover, restore, cost): not run. UNVERIFIED.
* The daily `jobs:classification:refresh` global query (`ORDER BY owner_id, task_id LIMIT 500`, no cursor) was not changed. EXPLAIN on the kept database: ordered index scan, about 92,000 buffers and 1.3 s before it found 500 due rows; when few rows are due it can walk the whole index. It runs once a day, not per login, but Blueprint 16.3 asks for cursor-bounded maintenance; a due-queue (owner-keyed) is the proper fix and overlaps DC-045.
* Whole-owner planning (`POST /plans` reads and locks all open tasks and blocks of the owner): 1.2 s for a 70,000-open-task owner after the change; needs an owner decision (task cap or planning window).
* `q` text search on `GET /tasks` is a per-owner scan (not measured, not indexed).
* Directory persistence, shard provisioning, online (no-freeze) moves, HTTP mapping for `OwnerMovingError`, real streaming-replica test.
* `test:scale:db` has run only on this Windows host; the CI step is unexecuted.
* The measurement ran before the final `error`-listener edit in `PostgresDatabase.transaction()`; no query or index changed afterwards.

## External access/configuration blockers

None for this code. Production provisioning, retention windows, publication and funding of load tests are owner actions.

## Shared decisions for reviewer A

1. Migration number 007 and independence from 004–006; whoever merges last must also update the exact applied-versions list in `scripts/contracts/test-db.mjs` (this branch lists 001, 002, 003, 007).
2. Retention windows (`historyHotDays=180`, `expiredGraceHours=24`) are proposals; owner decides. Jobs retention left to DC-045.
3. Default `statement_timeout` 15 s and idle-in-transaction 30 s are new defaults for the API pool (configurable); confirm they suit slower planning requests.
4. The timezone trigger function was replaced (same behavior, skips lookup for `UTC` and unchanged values).
5. `classification_history` ids are shard-local surrogate keys (re-issued on a move); confirm nothing external will reference them.
6. `GET /tasks` performs up to 100 classification refresh writes per request: consider moving that to background work.
7. A per-account task cap or planning window is needed before a 100,000-task account is supported.
8. No DC-002 contract change was needed (cursor already exists on `GET /tasks`).

## Review round 1

Finding (changes requested): an owner move could lose a saved change. `freeze()` stopped only NEW writes; a write already open could commit after the snapshot and vanish when the source copy was purged.

Fixed:
* `OwnerDirectory` now counts open writes per owner (`beginWrite`/`endWrite`, `waitForWrites`). `InProcessOwnerRouter.write()` registers the write right after the frozen check and releases it after the consistency token is issued.
* `moveOwner` freezes, then waits for open writes (default 10 s, option `writeDrainTimeoutMs`) before the snapshot. If they do not finish it throws `OwnerMoveError` ("N write(s) ... still open after X ms"), copies nothing and thaws.
* The read-only source snapshot is now committed before the target, so a failing source commit can no longer leave a target copy.
* Tests (`tests/scale-db/owner-routing-move.test.mjs`): a write is OPEN with a changed title when the move starts; the move does not finish while it is open; after commit the new title is on the target and the report matches. A second test proves the bounded wait fails clearly, thaws and copies nothing.

Documented as known limits (architecture doc section 7, runbook section 6): the freeze and open-write wait work only inside one process and must be solved before the router is connected to the app; archived `classification_history` does not count toward `HISTORY_LIMIT`, has no cap and nothing reads it yet; if the target commit succeeds but its acknowledgement is lost, the target keeps a copy until `purgeMovedOwner` is run against it (manual).

Tests (logs `*-r1.log`): lint, typecheck pass; `npm test` 751 passed, 3 skipped; `test:integration` 319 passed; `test:scale:db` 24 passed; `test:classification:db` 23 passed. Build and the other DB suites were not rerun: nothing they cover changed.

Merge notes:
* Timezone fix (D31-02) also exists in PR #44 (branch arda-dc-031), same function. Our `CREATE OR REPLACE FUNCTION dc002_check_timezone()` is idempotent, so the second PR to merge needs only a trivial cleanup of the duplicate.
* After PR #47 (DC-040) merges, its account-erasure test needs an entry for `classification_history_archive` (added here by migration 007). Not edited in this PR.

Reviewer and review outcome: pending (reviewer A). Next concrete action: reviewer A reviews the branch; owner decides retention windows and the load-test funding. Public publication remains an owner action.
