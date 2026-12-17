import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../../apps/api/src/app.ts';
import { createScratchDatabase, dropScratchDatabase, migrate } from '../../scripts/db/dc046-lib.mjs';
import { SCALES, seedDataset } from '../../scripts/db/dc046-dataset.mjs';

export const sessionId = randomUUID();

/** Scratch database migrated with every repository migration and seeded with the tiny skewed dataset. */
export async function createShard({ prefix = 'planpal-dc046-owner-', scale = SCALES.tiny } = {}) {
  const scratch = await createScratchDatabase('planpal_dc046');
  migrate(scratch.url);
  const pool = new pg.Pool({ connectionString: scratch.url.href, max: 4 });
  const seeder = await pool.connect();
  try { await seedDataset(seeder, scale, () => {}, prefix); } finally { seeder.release(); }
  const owners = {};
  for (const row of (await pool.query('SELECT owner_id::text AS id, tier FROM dc046_seed.owners ORDER BY n')).rows) (owners[row.tier] ??= []).push(row.id);
  return { name: scratch.name, url: scratch.url, pool, owners, async drop() { await pool.end(); await dropScratchDatabase(scratch.name); } };
}

export function appFor(database) {
  return createApp({ database, identity: { async verify(ownerId) { return { ownerId, sessionId }; } } });
}

export async function get(app, owner, route) {
  const response = await app.inject({ method: 'GET', url: '/api/v1' + route, headers: { authorization: 'Bearer ' + owner } });
  if (response.statusCode !== 200) throw new Error(`GET ${route.split('?')[0]} -> ${response.statusCode}`);
  return response.json();
}

/** Every task id of the owner, read through the real paginated API. */
export async function allTaskIds(app, owner, limit = 50) {
  const ids = []; let cursor = null;
  do {
    const page = await get(app, owner, `/tasks?limit=${limit}${cursor ? '&cursor=' + cursor : ''}`);
    ids.push(...page.items.map(item => item.id)); cursor = page.nextCursor;
  } while (cursor);
  return ids;
}
