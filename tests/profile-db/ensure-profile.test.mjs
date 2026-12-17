// DC-031: the per-request "create the profile if missing" step must not run the timezone
// trigger when the profile already exists. EXPLAIN ANALYZE reports how often each trigger ran.
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ENSURE_PROFILE } from '../../apps/api/src/modules/domain/http.ts';

const name = 'planpal_dc031_' + randomUUID().replaceAll('-', '');
let admin, client, created;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Loopback test database required.');
  admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  url.pathname = '/' + name;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url.href }, windowsHide: true });
  expect(migration.status).toBe(0);
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
});
afterAll(async () => {
  await client?.end();
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin?.end();
});

/** Trigger name -> calls, for one statement run inside a rolled-back transaction. */
async function triggerCalls(sql, params) {
  await client.query('BEGIN');
  try {
    const { rows } = await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params);
    return Object.fromEntries((rows[0]['QUERY PLAN'][0].Triggers ?? []).map((trigger) => [trigger['Trigger Name'], trigger.Calls]));
  } finally {
    await client.query('ROLLBACK');
  }
}
const profiles = async (owner) => Number((await client.query('SELECT count(*) FROM user_profiles WHERE owner_id=$1', [owner])).rows[0].count);

it('creates a missing profile once, with the timezone trigger and the inbox trigger', async () => {
  const owner = randomUUID();
  expect(await triggerCalls(ENSURE_PROFILE, [owner])).toEqual({ block_erased_owner: 1, profile_timezone: 1, create_owner_inbox: 1 });
  await client.query(ENSURE_PROFILE, [owner]);
  await client.query(ENSURE_PROFILE, [owner]);
  expect(await profiles(owner)).toBe(1);
  expect(Number((await client.query('SELECT count(*) FROM task_lists WHERE owner_id=$1 AND is_inbox', [owner])).rows[0].count)).toBe(1);
});

it('runs no trigger when the profile exists (the old statement ran the timezone trigger every time)', async () => {
  const owner = randomUUID();
  await client.query(ENSURE_PROFILE, [owner]);
  expect(await triggerCalls(ENSURE_PROFILE, [owner])).toEqual({});
  // DC-040: the plain INSERT also runs the erased-owner tombstone check (a BEFORE INSERT trigger).
  expect(await triggerCalls('INSERT INTO user_profiles(owner_id) VALUES ($1) ON CONFLICT DO NOTHING', [owner])).toEqual({ block_erased_owner: 1, profile_timezone: 1 });
});

it('two first requests racing still leave one profile and no error', async () => {
  const owner = randomUUID();
  const url = new URL(process.env.DATABASE_URL ?? '');
  url.pathname = '/' + name;
  const others = [new pg.Client({ connectionString: url.href }), new pg.Client({ connectionString: url.href })];
  await Promise.all(others.map((other) => other.connect()));
  try {
    await Promise.all(others.map((other) => other.query('BEGIN')));
    await others[0].query(ENSURE_PROFILE, [owner]);
    const second = others[1].query(ENSURE_PROFILE, [owner]); // waits on the first transaction's unique key
    await others[0].query('COMMIT');
    await second;
    await others[1].query('COMMIT');
  } finally {
    await Promise.all(others.map((other) => other.end()));
  }
  expect(await profiles(owner)).toBe(1);
});
