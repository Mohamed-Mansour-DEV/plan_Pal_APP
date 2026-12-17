# Data growth and migration runbook (DC-046)

Audience: the operator of the Plan Pal PostgreSQL deployment. Design background: [dc046-data-access.md](../architecture/dc046-data-access.md). Measured baseline: [docs/evidence/dc046](../evidence/dc046/handoff.md). Nothing here authorizes publishing or spending; provisioning is an owner action.

## 1. Watch these signals (thresholds are starting points, tune from measurement)

| Signal | Look at | Act when |
|---|---|---|
| Largest owner | `SELECT owner_id, count(*) FROM tasks GROUP BY 1 ORDER BY 2 DESC LIMIT 20` (run on a replica, off-peak) | any owner above ~50,000 tasks, or p95 of `GET /tasks`/`POST /plans` for that owner rising |
| Table and index size | `pg_total_relation_size` for `tasks`, `classifications`, `classification_history` | a table above ~100 GB or an index no longer fitting in `shared_buffers` + page cache |
| Connections | `PostgresDatabase.poolState()` (waiting > 0 for minutes) and `pg_stat_activity` | waiting callers, or `replicas × DB_POOL_MAX` near `max_connections × 0.8` |
| Slow statements | `pg_stat_statements` (mean/p95) and statement-timeout errors (SQLSTATE 57014) | any owner-facing statement above its budget |
| Vacuum health | `n_dead_tup`, `last_autovacuum`, transaction-id age | dead tuples growing faster than autovacuum clears |
| History growth | rows in `classification_history` older than the hot window | after the first retention run, if the backlog does not drain |

## 2. Applying schema changes at size

Migrations run in one transaction (`npm run db:migrate`), so they cannot use `CREATE INDEX CONCURRENTLY`. At small size this is fine. Before applying a migration that adds an index to a large live table:

1. Build the index out of band with the same name: `CREATE INDEX CONCURRENTLY IF NOT EXISTS <name> ON ...;` (outside a transaction, on the primary). If it fails it leaves an `INVALID` index: `DROP INDEX CONCURRENTLY <name>;` and retry.
2. Run `npm run db:migrate`. The migration's `IF NOT EXISTS` makes the statement a no-op.
3. `ANALYZE` the table.

Migration 007 is additive and independent of 004–006: it creates indexes and `classification_history_archive`, and replaces the timezone trigger function with an equivalent faster one. Roll back by dropping the new indexes/table and restoring the previous `dc002_check_timezone` body; no data change is involved.

## 3. Retention (run on a schedule, bounded)

```text
npm run jobs:retention
```

* Environment (all optional): `DATA_RETENTION_HISTORY_HOT_DAYS` (proposed 180), `DATA_RETENTION_EXPIRED_GRACE_HOURS` (proposed 24), `DATA_RETENTION_BATCH_SIZE` (1000), `DATA_RETENTION_MAX_BATCHES` (50).
* One run does at most `batchSize × maxBatches` rows per statement and prints counts. `truncated: true` means work remains: the next run continues. Schedule it daily with jitter, off-peak; several overlapping runs are safe (`SKIP LOCKED`).
* **The owner must decide the real windows before the first production run.** Until then do not enable the schedule in production.
* Erasure: deleting an account or task removes archived history too (foreign keys). Backups follow the documented backup-retention rules; restores must replay deletion records (Blueprint 16.1).

## 4. Hot owner isolation

Symptoms: one owner's requests dominate CPU or lock waits, or its planning requests are slow. Isolation is a directory pin plus a move (section 6): the owner gets its own shard and no other owner moves. Short term, apply an account task cap or planning window (owner decision) so a single account cannot exceed the envelope.

## 5. Adding a shard

1. Provision a PostgreSQL primary (and replicas) with the same extensions (`btree_gist`).
2. Run `npm run db:migrate` against it. **Both databases must have identical `schema_migrations` rows** (the move refuses otherwise).
3. Register it in the router's shard map and the directory (assign buckets or pin owners). The directory snapshot (`OwnerDirectory.snapshot()`) is the artifact to store and version; persist it in the control store chosen by DC-044 before the first production move.
4. Move a **small** owner first (section 6), watch for a day, then larger ones.

## 6. Moving an owner (rehearsed procedure)

`moveOwner` in `apps/api/src/data/owner-migration.ts` implements steps 2–6; the rehearsal is `tests/scale-db/owner-routing-move.test.mjs`.

1. Confirm both shards are at the same migration set; confirm the target has none of this owner's rows.
2. Freeze the owner (new writes return `OwnerMovingError`; the move then waits up to `writeDrainTimeoutMs`, default 10 s, for writes already open to finish and aborts with a clear error, thawing the owner and copying nothing, if they do not. The freeze and this wait work only inside one process: see the known limits in the architecture doc and solve it before the router is connected. The API layer must also map this to a retryable error, which is not wired yet; reads continue). Expected freeze time scales with the owner's rows: measure it on the whale-sized rehearsal (see evidence) before moving a real hot owner.
3. Copy all owner tables in one target transaction (FK order; the Inbox row is re-pointed to the source id).
4. Verify per table: row count, key fingerprint (ids), content fingerprint; verify other owners on the target are unchanged. Any mismatch aborts and rolls back; the owner stays on the source.
5. Commit the read-only source snapshot, then the target, flip the directory (epoch increases, old consistency tokens stop being honored), thaw.
6. Soak (hours to days, owner decision) with the source copy intact. Rollback during the soak: pin the owner back to the source (data written on the target meanwhile must be moved back with the same procedure reversed; do not just flip).
7. `purgeMovedOwner` on the source (refused while the directory still routes there). Run retention afterwards and `VACUUM (ANALYZE)` the affected tables.

If the target commit succeeds but the acknowledgement is lost, the target keeps a complete copy and the directory still routes to the source. Nothing is lost. The next move refuses ("Target already has this owner"); confirm the copy is unwanted, run `purgeMovedOwner` against the target, and retry.

Archived `classification_history_archive` rows are not counted by `HISTORY_LIMIT` and are not read by anything yet, so the archive has no cap (known limit).

What is not automated: directory persistence, a freeze-free (logical replication) move, bulk rebalancing, and cross-shard queries (none are needed by product rules today).

## 7. Capacity claim policy

Do not state support for the ten-million-account model from these rehearsals. The certified envelope requires the funded 5,000 RPS / 60-minute and 10,000 RPS / 10-minute tests with realistic distributions (Blueprint 16.4). Until then the status is **UNVERIFIED**.
