// DC-046 measurement: seeds a skewed synthetic dataset in a scratch database, then records p50/p95/p99
// request latency and EXPLAIN (ANALYZE, BUFFERS) plans for the REAL API queries, before (migrations
// 001-003) and after (all migrations) the DC-046 schema changes. Run:
//   npm run build --workspace @plan-pal/domain
//   node --env-file-if-exists=.env --import tsx scripts/db/dc046-measure.mjs [--scale=full|tiny] [--out=path.json] [--keep]
// Never prints DATABASE_URL or credentials. Scratch database is dropped unless --keep is given.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { createApp } from '../../apps/api/src/app.ts';
import { DEFAULT_POOL_CONFIG } from '../../apps/api/src/data/pool-config.ts';
import { createScratchDatabase, dropScratchDatabase, loopbackUrl, migrate, withDatabase } from './dc046-lib.mjs';
import { RecordingDatabase, explainAll, operations as buildOperations } from './dc046-explain.mjs';
import { SCALES, dropSeedSchema, seedDataset, summarize } from './dc046-dataset.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const scaleName = args.scale ?? 'full';
const scale = SCALES[scaleName];
if (!scale) throw new Error('Unknown scale.');
const log = message => process.stderr.write(message + '\n');
const sessionId = randomUUID();

const SAMPLES = scaleName === 'full' ? { whale: 10, hot: 40, mid: 150, small: 400 } : { whale: 1, hot: 3, mid: 10, small: 20 };
// The 'before' schema takes tens of seconds per whale request, so it is sampled less (stated in the report).
const BEFORE_SAMPLES = scaleName === 'full' ? { whale: 3, hot: 10, mid: 20, small: 40 } : SAMPLES;

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
const round = value => (value === null ? null : Math.round(value * 100) / 100);
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, p50: round(percentile(sorted, 50)), p95: round(percentile(sorted, 95)), p99: round(percentile(sorted, 99)), max: round(sorted.at(-1) ?? null) };
}

async function phase(label, url, owners, directPool, poolConfig) {
  const database = new RecordingDatabase(url.href, poolConfig);
  const app = createApp({ database, identity: { async verify(ownerId) { return { ownerId, sessionId }; } } });
  const call = async (owner, method, route, payload) => {
    const started = performance.now();
    const response = await app.inject({ method, url: '/api/v1' + route, headers: { authorization: 'Bearer ' + owner }, payload });
    return { ms: performance.now() - started, status: response.statusCode };
  };
  const midCursor = async owner => {
    const { rows } = await directPool.query(
      'SELECT created_at::text AS t, id FROM tasks WHERE owner_id=$1 ORDER BY created_at, id OFFSET (SELECT count(*)/2 FROM tasks WHERE owner_id=$1) LIMIT 1', [owner]);
    return rows[0] ? Buffer.from(JSON.stringify([rows[0].t, rows[0].id])).toString('base64url') : null;
  };
  const operations = buildOperations(call, midCursor);
  const results = {};
  for (const [tier, list] of Object.entries(owners)) {
    results[tier] = {};
    for (const [name, run] of Object.entries(operations)) {
      // The planner reads every open task of the owner by design, so whales get only a couple of samples.
      const limit = name.startsWith('POST /plans') && tier === 'whale' ? 2 : list.length;
      const times = []; const statuses = {};
      for (const owner of list.slice(0, limit)) {
        const { ms, status } = await run(owner);
        times.push(ms); if (status >= 400) statuses[status] = (statuses[status] ?? 0) + 1;
      }
      // Failed requests (for example a 15 s statement timeout) are counted, never hidden.
      results[tier][name] = { ...stats(times), ...(Object.keys(statuses).length ? { failed: statuses } : {}) };
    }
    log(`${label}: ${tier} done`);
  }
  // EXPLAIN the real statements for one representative owner of each tier.
  const plans = {};
  for (const [tier, list] of Object.entries(owners)) {
    plans[tier] = {};
    const owner = list[Math.floor(list.length / 2)];
    for (const [name, run] of Object.entries(operations)) {
      if (name.startsWith('POST /plans') && tier === 'whale') continue;
      database.capture = [];
      await run(owner);
      const statements = database.capture; database.capture = null;
      plans[tier][name] = await explainAll(directPool, statements);
    }
  }
  await app.close();
  return { results, plans };
}

// --reuse=<scratch db name>: re-run only the 'after' phase on a database kept by an earlier --keep run.
const reuse = typeof args.reuse === 'string' ? args.reuse : null;
const scratch = reuse ? { name: reuse, url: withDatabase(loopbackUrl(), reuse) } : await createScratchDatabase('planpal_dc046');
log(`scratch database ${scratch.name} created (scale=${scaleName})`);
const direct = new pg.Pool({ connectionString: scratch.url.href, max: 2 });
try {
  if (!reuse) {
    migrate(scratch.url, { through: '003' });
    const seeder = await direct.connect();
    await seedDataset(seeder, scale, log);
    seeder.release();
  }
  const dataset = await summarize(direct);
  log('dataset: ' + JSON.stringify(dataset.rows));

  const pick = async (tier, count) => (await direct.query(
    'SELECT owner_id::text AS id FROM dc046_seed.owners WHERE tier=$1 ORDER BY (abs(hashtext(n::text || $3::text))) LIMIT $2', [tier, count, 'dc046'])).rows.map(r => r.id);
  const owners = {};
  for (const tier of ['whale', 'hot', 'mid', 'small']) owners[tier] = await pick(tier, SAMPLES[tier]);

  // 'before' runs with a 10-minute statement timeout so slow requests are measured instead of cancelled;
  // 'after' runs with the shipped default (15 s) to prove the new paths fit inside it.
  const beforeOwners = Object.fromEntries(Object.entries(owners).map(([tier, list]) => [tier, list.slice(0, BEFORE_SAMPLES[tier])]));
  const before = reuse ? null : await phase('before', scratch.url, beforeOwners, direct, { ...DEFAULT_POOL_CONFIG, statementTimeoutMs: 120000 });
  migrate(scratch.url);
  await direct.query('ANALYZE');
  const after = await phase('after', scratch.url, owners, direct, DEFAULT_POOL_CONFIG);

  const indexes = (await direct.query(`
    SELECT relname AS table_name, pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size, pg_size_pretty(pg_relation_size(c.oid)) AS heap_size
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 12`)).rows;
  const server = (await direct.query("SELECT current_setting('server_version') AS version, current_setting('shared_buffers') AS shared_buffers, current_setting('work_mem') AS work_mem")).rows[0];
  if (!args.keep) await dropSeedSchema(direct);
  const report = { ticket: 'DC-046', measuredAt: new Date().toISOString(), scale: scaleName, targetClaim: 'none',
    dataset, samples: { after: SAMPLES, before: BEFORE_SAMPLES }, statementTimeoutMs: { before: 120000, after: DEFAULT_POOL_CONFIG.statementTimeoutMs }, server, tableSizes: indexes, before, after };
  if (args.out) {
    mkdirSync(path.dirname(path.resolve(String(args.out))), { recursive: true });
    writeFileSync(path.resolve(String(args.out)), JSON.stringify(report, null, 2) + '\n');
    log('report written');
  } else process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} finally {
  await direct.end();
  if (!args.keep) await dropScratchDatabase(scratch.name);
  else log(`kept scratch database ${scratch.name}`);
}
