// DC-046 rehearsal on the kept measurement database (see dc046-measure.mjs --keep):
//  1. moves the largest ("whale") owner and one hot owner to a second scratch database and verifies them;
//  2. runs bounded retention batches and records their duration.
//   node --env-file-if-exists=.env --import tsx scripts/db/dc046-scale-rehearsal.mjs --source=<scratch db> [--out=path.json]
// The source database is left in place (drop it with --drop); the target is always dropped.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { OwnerDirectory } from '../../apps/api/src/data/owner-routing.ts';
import { OWNER_TABLES, moveOwner, purgeMovedOwner } from '../../apps/api/src/data/owner-migration.ts';
import { archiveClassificationHistory, purgeExpired } from '../../apps/api/src/data/retention.ts';
import { createScratchDatabase, dropScratchDatabase, loopbackUrl, migrate, withDatabase } from './dc046-lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
if (typeof args.source !== 'string') throw new Error('--source=<scratch database> is required.');
const log = message => process.stderr.write(message + '\n');
const sourceUrl = withDatabase(loopbackUrl(), args.source);
const source = new pg.Client({ connectionString: sourceUrl.href });
await source.connect();
const target = await createScratchDatabase('planpal_dc046');
migrate(target.url);
const targetClient = new pg.Client({ connectionString: target.url.href });
await targetClient.connect();
const timed = async fn => { const start = performance.now(); const value = await fn(); return { value, seconds: Math.round((performance.now() - start) / 10) / 100 }; };

try {
  const owners = (await source.query(`
    (SELECT owner_id::text AS id, tier FROM dc046_seed.owners WHERE tier = 'whale' ORDER BY n LIMIT 1)
    UNION ALL (SELECT owner_id::text, tier FROM dc046_seed.owners WHERE tier = 'hot' ORDER BY n LIMIT 1)`)).rows;
  const directory = OwnerDirectory.evenly(['source']);
  const moves = [];
  for (const { id, tier } of owners) {
    const counts = {};
    for (const { table } of OWNER_TABLES) counts[table] = Number((await source.query(`SELECT count(*) AS n FROM ${table} WHERE owner_id = $1`, [id])).rows[0].n);
    const { value: report, seconds } = await timed(() => moveOwner(source, targetClient, { ownerId: id, from: 'source', to: 'target', directory }));
    const allMatch = report.tables.every(t => t.source === t.target && t.keysMatch && t.contentMatch);
    log(`moved ${tier} owner: ${report.rows} rows in ${seconds}s, verified=${allMatch}`);
    const purge = await timed(() => purgeMovedOwner(source, id, 'source', directory));
    moves.push({ tier, rows: report.rows, perTable: counts, copyAndVerifySeconds: seconds, purgeSeconds: purge.seconds,
      verified: allMatch, foreignOwnersUntouched: report.foreignOwnersUntouched, routedTo: directory.shardOf(id) });
  }

  const db = new PostgresDatabase(sourceUrl.href);
  const cutoff = new Date(Date.now() - 180 * 86_400_000);
  const before = Number((await source.query('SELECT count(*) AS n FROM classification_history WHERE recorded_at < $1', [cutoff.toISOString()])).rows[0].n);
  const archive = await timed(() => archiveClassificationHistory(db, cutoff, { batchSize: 1000, maxBatches: 20, jitterMs: 0 }));
  const purge = await timed(() => purgeExpired(db, new Date(), { historyHotDays: 180, expiredGraceHours: 24 }, { batchSize: 1000, maxBatches: 20, jitterMs: 0 }));
  await db.close();
  const retention = { historyOlderThanWindowBefore: before, archive: { ...archive.value, seconds: archive.seconds, secondsPerBatch: Math.round(archive.seconds / Math.max(1, archive.value.batches) * 1000) / 1000 },
    purge: { ...purge.value, seconds: purge.seconds } };
  log('retention: ' + JSON.stringify(retention));

  const report = { ticket: 'DC-046', measuredAt: new Date().toISOString(), moves, retention };
  if (args.out) { mkdirSync(path.dirname(path.resolve(String(args.out))), { recursive: true }); writeFileSync(path.resolve(String(args.out)), JSON.stringify(report, null, 2) + '\n'); }
  else process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} finally {
  await targetClient.end(); await source.end();
  await dropScratchDatabase(target.name);
  if (args.drop) await dropScratchDatabase(args.source);
}
