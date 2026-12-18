import { afterAll, beforeAll, expect, it } from 'vitest';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { archiveClassificationHistory, purgeExpired } from '../../apps/api/src/data/retention.ts';
import { createShard } from './helpers.mjs';

let shard, db;
const NOW = new Date();
const count = async (sql, params = []) => Number((await shard.pool.query(sql, params)).rows[0].n);

beforeAll(async () => {
  shard = await createShard();
  db = new PostgresDatabase(shard.url.href);
}, 120000);
afterAll(async () => { await db?.close(); await shard?.drop(); });

it('archives old history in bounded batches without losing, duplicating or re-owning a row', async () => {
  // Age half of the history: seeded rows are recent; push some 400 days back.
  await shard.pool.query(`UPDATE classification_history SET recorded_at = recorded_at - interval '400 days' WHERE id % 2 = 0`);
  const total = await count('SELECT count(*)::int AS n FROM classification_history');
  const old = await count("SELECT count(*)::int AS n FROM classification_history WHERE recorded_at < now() - interval '180 days'");
  expect(old).toBeGreaterThan(50);
  const before = (await shard.pool.query('SELECT id, owner_id, task_id, snapshot, recorded_at FROM classification_history ORDER BY id')).rows;

  const cutoff = new Date(NOW.getTime() - 180 * 86_400_000);
  const first = await archiveClassificationHistory(db, cutoff, { batchSize: 40, maxBatches: 2, jitterMs: 0 });
  expect(first).toMatchObject({ moved: 80, batches: 2, truncated: true }); // bounded: stopped with work remaining
  const rest = await archiveClassificationHistory(db, cutoff, { batchSize: 40, maxBatches: 1000, jitterMs: 0 });
  expect(rest.truncated).toBe(false);
  expect(first.moved + rest.moved).toBe(old);

  expect(await count('SELECT count(*)::int AS n FROM classification_history WHERE recorded_at < $1', [cutoff.toISOString()])).toBe(0);
  expect(await count('SELECT count(*)::int AS n FROM classification_history') + await count('SELECT count(*)::int AS n FROM classification_history_archive')).toBe(total);
  const after = (await shard.pool.query(`
    SELECT id, owner_id, task_id, snapshot, recorded_at FROM classification_history
    UNION ALL SELECT id, owner_id, task_id, snapshot, recorded_at FROM classification_history_archive ORDER BY id`)).rows;
  expect(after).toEqual(before); // same ids, owners, tasks, snapshots and timestamps
  // Idempotent: a rerun finds nothing to move.
  expect(await archiveClassificationHistory(db, cutoff, { batchSize: 40, maxBatches: 5, jitterMs: 0 })).toMatchObject({ moved: 0, batches: 0 });
});

it('archived history is erased with its task and with its owner (deletion still reaches cold storage)', async () => {
  const { rows: [row] } = await shard.pool.query('SELECT owner_id, task_id FROM classification_history_archive LIMIT 1');
  await shard.pool.query('DELETE FROM tasks WHERE owner_id=$1 AND id=$2', [row.owner_id, row.task_id]);
  expect(await count('SELECT count(*)::int AS n FROM classification_history_archive WHERE task_id=$1', [row.task_id])).toBe(0);
  const { rows: [other] } = await shard.pool.query('SELECT owner_id FROM classification_history_archive LIMIT 1');
  await shard.pool.query('DELETE FROM user_profiles WHERE owner_id=$1', [other.owner_id]);
  expect(await count('SELECT count(*)::int AS n FROM classification_history_archive WHERE owner_id=$1', [other.owner_id])).toBe(0);
});

it('purges only expired transient rows, honoring the grace window and the replay-protection window', async () => {
  const live = {
    proposals: await count("SELECT count(*)::int AS n FROM plan_proposals WHERE expires_at >= now() - interval '24 hours'"),
    drafts: await count("SELECT count(*)::int AS n FROM command_drafts WHERE expires_at >= now() - interval '24 hours'"),
    records: await count('SELECT count(*)::int AS n FROM execution_records WHERE retain_until >= now()'),
  };
  const expired = {
    proposals: await count("SELECT count(*)::int AS n FROM plan_proposals WHERE expires_at < now() - interval '24 hours'"),
    drafts: await count("SELECT count(*)::int AS n FROM command_drafts WHERE expires_at < now() - interval '24 hours'"),
    records: await count('SELECT count(*)::int AS n FROM execution_records WHERE retain_until < now()'),
  };
  expect(expired.proposals).toBeGreaterThan(0);
  expect(expired.records).toBeGreaterThan(0);
  const result = await purgeExpired(db, new Date(), { historyHotDays: 180, expiredGraceHours: 24 }, { batchSize: 25, maxBatches: 10_000, jitterMs: 0 });
  expect(result.planProposals.deleted).toBe(expired.proposals);
  expect(result.commandDrafts.deleted).toBe(expired.drafts);
  expect(result.executionRecords.deleted).toBe(expired.records);
  expect(await count('SELECT count(*)::int AS n FROM plan_proposals')).toBe(live.proposals);
  expect(await count('SELECT count(*)::int AS n FROM command_drafts')).toBe(live.drafts);
  expect(await count('SELECT count(*)::int AS n FROM execution_records')).toBe(live.records);
});

it('purge reads the expired prefix of an index (retention scans are index-bounded)', async () => {
  for (const [table, column] of [['plan_proposals', 'expires_at'], ['command_drafts', 'expires_at'], ['execution_records', 'retain_until'], ['classification_history', 'recorded_at']]) {
    const client = await shard.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL enable_seqscan = off');
      const { rows } = await client.query(`EXPLAIN (FORMAT JSON) SELECT 1 FROM ${table} WHERE ${column} < now() - interval '1 day' ORDER BY ${column} LIMIT 100`);
      const plan = JSON.stringify(rows[0]['QUERY PLAN']);
      expect(plan, table).toContain('Index');
      expect(plan, table).not.toContain('Seq Scan');
    } finally { await client.query('ROLLBACK'); client.release(); }
  }
});
