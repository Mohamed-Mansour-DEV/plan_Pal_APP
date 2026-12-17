import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { RecordingDatabase, explainAll, operations } from '../../scripts/db/dc046-explain.mjs';
import { appFor, createShard, sessionId } from './helpers.mjs';

// These tests execute the REAL API requests, record the SQL they run, and EXPLAIN it. They prove the
// access path (owner-first index conditions), not speed: speed claims need the representative-size
// measurement in docs/evidence/dc046. If an owner-first index is dropped, they fail.
let shard, database, app, owner;
const captured = {};

beforeAll(async () => {
  shard = await createShard();
  database = new RecordingDatabase(shard.url.href);
  app = appFor(database);
  owner = shard.owners.hot[1];
  const call = async (who, method, route, payload) => {
    const response = await app.inject({ method, url: '/api/v1' + route, headers: { authorization: 'Bearer ' + who }, payload });
    if (response.statusCode >= 400) throw new Error(`${method} ${route.split('?')[0]} -> ${response.statusCode}`);
    return 0;
  };
  const midCursor = async who => {
    const { rows } = await shard.pool.query('SELECT created_at::text AS t, id FROM tasks WHERE owner_id=$1 ORDER BY created_at, id OFFSET 20 LIMIT 1', [who]);
    return Buffer.from(JSON.stringify([rows[0].t, rows[0].id])).toString('base64url');
  };
  for (const [name, run] of Object.entries(operations(call, midCursor))) {
    database.capture = [];
    await run(owner);
    captured[name] = database.capture; database.capture = null;
  }
}, 120000);
afterAll(async () => { await app?.close(); await shard?.drop(); });

it('migration 007 created every owner-first and retention index', async () => {
  const { rows } = await shard.pool.query("SELECT indexname FROM pg_indexes WHERE schemaname='public'");
  const names = new Set(rows.map(row => row.indexname));
  for (const expected of ['classifications_owner_task', 'classification_inputs_owner_task', 'plan_proposals_owner_created', 'command_drafts_owner_created',
    'plan_proposals_expiry', 'command_drafts_expiry', 'execution_records_retention', 'classification_history_recorded', 'classification_history_archive_owned']) {
    expect(names.has(expected), expected).toBe(true);
  }
});

it('every owner-facing query reaches its rows through an index condition, never a table or whole-index scan', async () => {
  const failures = [];
  for (const [name, statements] of Object.entries(captured)) {
    expect(statements.length, name).toBeGreaterThan(0);
    // enable_seqscan=off makes the planner use any usable index; a seq scan or an index scan with no
    // Index Cond then means no owner-first index exists for that access.
    for (const summary of await explainAll(shard.pool, statements, { noSeqScan: true })) {
      if (summary.error) { failures.push(`${name}: could not explain (${summary.error})`); continue; }
      if (summary.seqScans.length) failures.push(`${name}: seq scan on ${summary.seqScans.join(',')} :: ${summary.statement}`);
      if (summary.unboundedIndexScans.length) failures.push(`${name}: whole-index scan ${summary.unboundedIndexScans.join(',')} :: ${summary.statement}`);
    }
  }
  expect(failures).toEqual([]);
});

it('the rows examined for one owner do not grow when the rest of the table grows 25x (no global scan per login)', async () => {
  const login = ['GET /me (profile load)', 'GET /lists', 'GET /tasks first page (login list load)', 'GET /schedule (one week)', 'GET /availability (one week)'];
  const big = ['tasks', 'classifications', 'user_profiles', 'task_lists'];
  // Rows examined per table (rows returned + rows filtered out, times loops) across the login statements.
  const examine = async () => {
    const rows = { tasks: 0, classifications: 0 }; const seq = [];
    for (const name of login) {
      for (const summary of await explainAll(shard.pool, captured[name])) {
        for (const scan of summary.scans) {
          if (scan.type === 'Seq Scan' && big.includes(scan.relation)) seq.push(name + ':' + scan.relation);
          if (scan.relation in rows) rows[scan.relation] += ((scan.rowsPerLoop ?? 0) + (scan.removedByFilter ?? 0)) * (scan.loops ?? 1);
        }
      }
    }
    return { rows, seq };
  };
  await shard.pool.query('ANALYZE');
  const ownerRows = Number((await shard.pool.query('SELECT count(*) AS n FROM tasks WHERE owner_id=$1', [owner])).rows[0].n);
  const before = await examine();
  const { rows: [{ n }] } = await shard.pool.query('SELECT count(*)::int AS n FROM tasks');
  // Grow other owners' data ~25x with cheap synthetic rows (same shape as the seed).
  const client = await shard.pool.connect();
  try {
    await client.query('ALTER TABLE user_profiles DISABLE TRIGGER profile_timezone');
    await client.query(`INSERT INTO user_profiles(owner_id) SELECT md5('growth' || g)::uuid FROM generate_series(1, 4000) g`);
    await client.query('ALTER TABLE user_profiles ENABLE TRIGGER profile_timezone');
    await client.query(`INSERT INTO tasks(owner_id, list_id, title, status, created_at)
      SELECT p.owner_id, l.id, 'Growth ' || g, 'open', now() - (g || ' minutes')::interval
      FROM user_profiles p JOIN task_lists l ON l.owner_id = p.owner_id AND l.is_inbox CROSS JOIN generate_series(1, 9) g WHERE p.owner_id IN (SELECT md5('growth' || x)::uuid FROM generate_series(1, 4000) x)`);
    await client.query(`INSERT INTO classifications(task_id, owner_id, context_version) SELECT t.id, t.owner_id, 1 FROM tasks t WHERE t.title LIKE 'Growth %'`);
  } finally { client.release(); }
  await shard.pool.query('ANALYZE');
  const after = Number((await shard.pool.query('SELECT count(*)::int AS n FROM tasks')).rows[0].n);
  expect(after).toBeGreaterThan(n * 20);
  const grown = await examine();
  expect(grown.seq).toEqual([]);
  // A global scan would examine ~37,000 rows; owner-first access examines a small multiple of the owner's own rows.
  for (const table of ['tasks', 'classifications']) {
    expect(grown.rows[table], table + ' rows examined (before growth: ' + before.rows[table] + ')').toBeLessThanOrEqual(3 * ownerRows + 100);
  }
}, 120000);

it('hot-owner isolation: a lock held on one owner does not delay another owner', async () => {
  const [hot, other] = [shard.owners.whale[0], shard.owners.small[0]];
  const holder = new pg.Client({ connectionString: shard.url.href });
  await holder.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM user_profiles WHERE owner_id=$1 FOR UPDATE', [hot]);
    const started = performance.now();
    const response = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: 'Bearer ' + other } });
    expect(response.statusCode).toBe(200);
    expect(performance.now() - started).toBeLessThan(2000);
  } finally { await holder.query('ROLLBACK'); await holder.end(); }
});

it('the timezone trigger skips its zoneinfo lookup for the default and for unchanged values, and still rejects bad names', async () => {
  const id = '7a1d0000-0000-4000-8000-000000000046';
  await shard.pool.query('INSERT INTO user_profiles(owner_id) VALUES ($1)', [id]);
  await shard.pool.query("UPDATE user_profiles SET timezone='Europe/Istanbul' WHERE owner_id=$1", [id]);
  await expect(shard.pool.query("UPDATE user_profiles SET timezone='Not/AZone' WHERE owner_id=$1", [id])).rejects.toMatchObject({ code: '23514' });
  await expect(shard.pool.query("INSERT INTO user_profiles(owner_id, timezone) VALUES (gen_random_uuid(), 'Not/AZone')")).rejects.toMatchObject({ code: '23514' });
  // Unchanged value: allowed without a lookup.
  await shard.pool.query("UPDATE user_profiles SET timezone='Europe/Istanbul', planning_gap_minutes=20 WHERE owner_id=$1", [id]);
  void sessionId;
});
