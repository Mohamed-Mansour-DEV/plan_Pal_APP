# DC-046 — Large-data query and routing architecture

Scope: how the API reads and writes owner data at a retention model of hundreds of rows per account and millions of accounts, and the rehearsed path to grow beyond one PostgreSQL primary. Measured numbers are in [docs/evidence/dc046](../evidence/dc046/handoff.md). **No target-scale claim is made here or there** (see "What this does not prove").

## 1. Owner-first access rule

Every owner-scoped table is read and written by `owner_id` first. A query that cannot name the owner is a maintenance query and must be index-bounded and batched.

| Path | Statement shape | Access path |
|---|---|---|
| Profile load (`GET /me`) | `user_profiles` PK, goals/responsibilities by `(owner_id, id)` | PK / unique `(owner_id, id)` |
| Login-time classification refresh check (`GET /tasks`) | `classifications` by `owner_id` + due predicate | **`classifications_owner_task`** (new; before DC-046 this had no owner index) |
| Task list page | `WHERE owner_id=$1 [AND status=…] AND (created_at,id) > ($cursor)` `ORDER BY created_at,id LIMIT n+1` | `tasks_owner_keyset`, `tasks_owner_status`, `tasks_owner_list` (DC-002) |
| Schedule / availability for a range | `owner_id=$1 AND tstzrange(...) && tstzrange($2,$3)` | `schedule_blocks_owned_time`, GiST exclusion indexes (DC-002) |
| Plan proposal | owner profile, all open tasks of the owner, owner blocks, owner availability | owner indexes above (see "Known limit: whole-owner planning") |
| Expiry / retention | expired prefix of `expires_at`, `retain_until`, `recorded_at` | **new** `*_expiry`, `execution_records_retention`, `classification_history_recorded` |

`tests/scale-db/query-plans.test.mjs` runs the real requests, records the SQL they execute, and fails if any statement uses a sequential scan or an index scan with no index condition (with `enable_seqscan=off`, which makes the planner use any usable index). A second test grows the rest of the table 25x and fails if the work for one owner grows with it. Dropping `classifications_owner_task` makes both fail (verified once; see evidence).

## 2. Keyset pagination

`GET /tasks` already pages by `(created_at, id)` with an opaque `nextCursor` (DC-008). DC-046 keeps that contract shape unchanged and only guarantees the index supports it. Ties on `created_at` are broken by `id`; a page fetches `limit+1` rows to know whether another page exists. Cursors never use `OFFSET`. `tests/scale-db` and the measurement script page through the real endpoint, including from the middle of a 100,000-task owner.

No DC-002 contract change was needed.

## 3. Connection pool bounds

`apps/api/src/data/pool-config.ts` (all optional, validated at startup; an invalid value names the variable only):

| Variable | Default | Range |
|---|---:|---|
| `DB_POOL_MAX` | 5 (unchanged) | 1–50 |
| `DB_POOL_CONNECTION_TIMEOUT_MS` | 1000 (unchanged) | 100–10,000 |
| `DB_POOL_IDLE_TIMEOUT_MS` | 30,000 | 1,000–600,000 |
| `DB_STATEMENT_TIMEOUT_MS` | 15,000 | 500–120,000 |
| `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` | 30,000 | 1,000–300,000 |

Budget rule: `replicas × DB_POOL_MAX + workers + maintenance ≤ 0.8 × max_connections`, and keep PgBouncer-style pooling in front of PostgreSQL once that product exceeds a few hundred. `PostgresDatabase.poolState()` exposes total/idle/waiting for DC-047 dashboards. The defaults are starting points, not tuned values (see the evidence limitations).

## 4. Owner routing

`apps/api/src/data/owner-routing.ts` is a library in the API process, not a service.

* `OwnerDirectory`: 4,096 fixed buckets (`sha256(owner_id)`) mapped to shard ids, plus per-owner **pins**. A pin isolates a hot owner on its own shard without moving anyone else. The snapshot is JSON so a durable control store can hold it later; it is deliberately not a table yet.
* `InProcessOwnerRouter.write(owner, fn)` runs `fn` in one transaction on the owner's primary and returns a **consistency token** `{shard, epoch, position}` (the primary's WAL position after commit).
* `InProcessOwnerRouter.read(owner, fn, {after?, staleOk?})` runs `fn` on the primary unless a replica is registered **and** either the caller opted into `staleOk`, or the replica proves it has replayed `after.position`.
* With one shard (today) it is a pass-through.

### Read-after-write consistency (definition)

1. A write is acknowledged only after commit on the owner's primary.
2. A caller that holds the token from its own write always reads state that includes that write: the router serves it from the primary, or from a replica that reports `pg_last_wal_replay_lsn() >= token.position`. A replica that cannot prove this is never used for that read.
3. Reads without a token or `staleOk` go to the primary (safe default).
4. A token is valid only for the routing epoch that issued it. After an owner moves, old tokens are ignored and the read uses the new primary.
5. During an owner move, writes for that owner fail with `OwnerMovingError`; reads continue from the source until the flip.
6. Across owners there is no ordering guarantee (and none is needed: no product rule joins two owners).

Tested in `tests/foundation/data-access.test.ts` (rules 1–5 with fake shards) and `tests/scale-db/owner-routing-move.test.mjs` (real PostgreSQL write, real WAL position token, lagging-replica fallback, LSN probe).

## 5. Retention and archive

`apps/api/src/data/retention.ts` + `npm run jobs:retention`:

* Classification history older than the hot window moves to `classification_history_archive` in batches (`FOR UPDATE SKIP LOCKED`, oldest first, original id kept). The archive has the same foreign keys, so deleting a task or account also erases archived rows (erasure and backup-retention rules from Blueprint 16.1 still reach cold storage).
* Expired `plan_proposals` and `command_drafts` (after a grace) and `execution_records` past `retain_until` are deleted in batches from the expired prefix of an index.
* Every run is bounded (`batchSize`, `maxBatches`), jittered, resumable and reports `truncated` when work remains.

The retention windows (`historyHotDays=180`, `expiredGraceHours=24`) are **proposed defaults, not product rules**: the owner decides them. Job rows are not purged here because DC-045 owns the job lifecycle.

## 6. Shard / partition move

`apps/api/src/data/owner-migration.ts`: freeze the owner's writes → wait for writes that are already open (bounded, default 10 s; otherwise the move fails and thaws) → copy every owner table in foreign-key order into the target in one transaction → verify per-table row count, key fingerprint and content fingerprint → verify other owners on the target are untouched → flip the directory → thaw → purge the source later (`purgeMovedOwner`, refused until the directory points elsewhere). Failure anywhere before the flip rolls back and leaves the owner on the source. The read-only source snapshot is committed first, then the target. If the target commit succeeds but its acknowledgement is lost (for example a dropped connection), the target keeps a complete copy while the directory still routes to the source: nothing is lost and reads and writes stay on the source, but the next `moveOwner` refuses ("Target already has this owner"). Clean up by checking the copy is unwanted and running `purgeMovedOwner(targetConnection, ownerId, targetShard, directory)` against the target, then retry. This is manual; it is not automated. Rehearsal evidence is in the handoff; the operator procedure is [docs/runbooks/data-growth-and-migration.md](../runbooks/data-growth-and-migration.md).

* UUID primary keys and all list/task/goal/block ids are preserved exactly. `classification_history` ids are shard-local surrogate keys that nothing references; they are re-issued from the target sequence.
* A test fails if a table with an `owner_id` column exists that is neither moved nor explicitly excluded, so later tickets cannot silently strand data.
* Declarative partitioning is the in-database alternative (hash partition `tasks` and children by `owner_id`). It is not applied now: it removes no write bottleneck and complicates the composite foreign keys. The owner-first indexes and this directory keep that choice open.

## 7. Known limits (stated, not hidden)

* **Whole-owner planning.** `POST /plans` locks and reads every open task and every block of the owner by design (deterministic planner, DC-014/015). Cost is O(owner's open tasks). A 100,000-task owner is slow; this is a product/limits decision (per-account task cap or planning window) for the owner, recorded as a shared decision.
* **Text search** (`q` filter on `GET /tasks`) is a per-owner scan with `strpos`; it is bounded by one owner's rows but not index-assisted.
* **One write region, one primary** per shard: replicas help reads, not write contention.
* Directory persistence, shard provisioning and online (no-freeze) moves are not built.
* **The freeze and the open-write wait work only inside one process.** `OwnerDirectory` keeps the frozen set and the open-write count in memory, and the router is the only writer that registers. With several API processes (or any writer that bypasses the router), another process can still start or hold a write during a move. This must be solved before the router is connected to the app: for example a shared freeze flag in the control store that every process checks, or a database-level lock on the owner's profile row taken by every write. Until then the move is a rehearsal procedure, not a production one.
* **Archived `classification_history` is unbounded and unread.** `HISTORY_LIMIT` counts only live rows, archived rows are not counted against it, and no endpoint or job reads the archive yet. The archive can grow without a cap; a cap and a reader belong to a later ticket.
* **Timezone trigger function.** Migration 007 replaces `dc002_check_timezone()` with `CREATE OR REPLACE`, so it can run after (or before) the same fix in PR #44 (DC-031, D31-02) without error. Whichever PR merges second needs only a trivial cleanup of the duplicate definition.

## 8. What this does not prove

The rehearsal dataset is ~2.8 million tasks (see evidence) against a modelled 2 billion. Plans, buffer counts and p95 on that dataset show the access paths are owner-bounded; they do not certify throughput, storage, vacuum behaviour, failover or cost at the 10-million-account model. Target support stays **UNVERIFIED** until the funded load tests in Blueprint 16.4 run.
