import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';

const a = randomUUID(), b = randomUUID();
const name = 'planpal_dc007_' + randomUUID().replaceAll('-', '');
let admin, database, app, created;
const token = owner => owner + ':session';
function makeApp() {
  return createApp({ database, identity: { async verify(value) {
    if (![token(a), token(b)].includes(value)) throw new Error();
    return { ownerId: value.split(':')[0], sessionId: randomUUID() };
  } } });
}
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('Loopback test database required.');
  admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  url.pathname = '/' + name;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], {
    env: { ...process.env, DATABASE_URL: url.href }, windowsHide: true,
  });
  expect(migration.status).toBe(0);
  database = new PostgresDatabase(url.href);
  app = makeApp();
});
afterAll(async () => {
  await app?.close();
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin?.end();
});
async function call(owner, method, status, body) {
  const response = await app.inject({ method, url:'/api/v1/me', headers:{authorization:'Bearer '+token(owner)}, payload:body });
  expect(response.statusCode, response.body).toBe(status);
  return response.json();
}
const entry = (title = 'Goal') => ({ id:randomUUID(), title, description:null, active:true });

it('initializes private profile defaults and explicit empty context', async () => {
  const blank = await call(a,'GET',200);
  expect(blank).toMatchObject({ owner_id:a, version:1, context_version:1, goals:[], responsibilities:[], timezone:'UTC', planning_gap_minutes:10 });
  expect((await call(b,'GET',200)).owner_id).toBe(b);
});
it('persists all profile fields across separately verified sessions', async () => {
  const before = await call(a,'GET',200);
  const goals = [entry('Study')], responsibilities = [entry('Family')];
  const updated = await call(a,'PATCH',200,{expected_version:before.version,timezone:'Europe/Istanbul',planning_gap_minutes:20,goals,responsibilities});
  expect(updated.context_version).toBe(before.context_version+1);
  expect(await call(a,'GET',200)).toEqual(updated);
  expect(updated).toMatchObject({goals,responsibilities});
});
it('does not increment context for reorder-only or identical patches', async () => {
  const before = await call(a,'GET',200);
  const after = await call(a,'PATCH',200,{expected_version:before.version,goals:[...before.goals].reverse()});
  expect(after).toEqual(before);
});
it('rejects invalid timezone, fractional/out-of-range gap and blank context', async () => {
  const p = await call(a,'GET',200);
  for (const fields of [{timezone:'Not/AZone'},{planning_gap_minutes:-1},{planning_gap_minutes:61},{planning_gap_minutes:1.5},{goals:[entry('   ')]}]) {
    await call(a,'PATCH',422,{expected_version:p.version,...fields});
  }
  expect(await call(a,'GET',200)).toEqual(p);
});
it('enforces duplicate IDs case-insensitively and five active entries', async () => {
  const p = await call(a,'GET',200);
  const goal = entry();
  await call(a,'PATCH',422,{expected_version:p.version,goals:[goal,{...goal,id:goal.id.toUpperCase()}]});
  await call(a,'PATCH',422,{expected_version:p.version,responsibilities:Array.from({length:6},()=>entry())});
  const five = await call(a,'PATCH',200,{expected_version:p.version,responsibilities:Array.from({length:5},()=>entry())});
  expect(five.responsibilities).toHaveLength(5);
});
it('rejects foreign goal and responsibility IDs without partial updates', async () => {
  const owned = await call(a,'GET',200), other = await call(b,'GET',200);
  for (const kind of ['goals','responsibilities']) {
    await call(b,'PATCH',404,{expected_version:other.version,timezone:'Europe/London',[kind]:owned[kind]});
    expect(await call(b,'GET',200)).toEqual(other);
  }
  await call(a,'PATCH',422,{expected_version:owned.version,owner_id:b,timezone:'UTC'});
});
it('allows only one concurrent update to a profile version', async () => {
  const p = await call(a,'GET',200);
  const results = await Promise.all([15,25].map(planning_gap_minutes => app.inject({
    method:'PATCH',url:'/api/v1/me',headers:{authorization:'Bearer '+token(a)},
    payload:{expected_version:p.version,planning_gap_minutes},
  })));
  expect(results.map(result=>result.statusCode).sort()).toEqual([200,409]);
});
it('keeps timestamps intact, marks classifications stale on semantic changes and preserves referenced goals', async () => {
  const profile = await call(a,'GET',200), taskId = randomUUID();
  await database.transaction(async client => {
    await client.query('INSERT INTO tasks(id,owner_id,title,goal_id,due_at) VALUES ($1,$2,$3,$4,$5)',
      [taskId,a,'Existing task',profile.goals[0].id,'2026-12-10T12:00:00Z']);
    await client.query("INSERT INTO classifications(task_id,owner_id,state,important,urgent,quadrant,context_version,source,classified_at) VALUES ($1,$2,'classified',true,false,'Q2',$3,'manual',now())",
      [taskId,a,profile.context_version]);
  });
  const updated = await call(a,'PATCH',200,{expected_version:profile.version,goals:[],timezone:'America/New_York'});
  expect(updated.goals).toHaveLength(1);
  expect(updated.goals[0].active).toBe(false);
  const check = await database.transaction(async client => (await client.query(
    'SELECT c.stale,t.due_at FROM tasks t JOIN classifications c ON c.task_id=t.id WHERE t.owner_id=$1 AND t.id=$2',[a,taskId])).rows[0]);
  expect(check.stale).toBe(true);
  expect(check.due_at.toISOString()).toBe('2026-12-10T12:00:00.000Z');
});
it('represents skipped context as empty arrays for accounts without referenced goals', async () => {
  const p = await call(b,'GET',200);
  const update = await call(b,'PATCH',200,{expected_version:p.version,goals:[],responsibilities:[]});
  expect(update.goals).toEqual([]);
  expect(update.responsibilities).toEqual([]);
});

it('treats reordered context as the same semantic profile and accepts inactive history beyond five', async () => {
  const before = await call(b,'GET',200);
  const items = Array.from({length:5},()=>entry());
  const active = await call(b,'PATCH',200,{expected_version:before.version,goals:[...items,{...entry(),active:false}]});
  const same = await call(b,'PATCH',200,{expected_version:active.version,goals:[...active.goals].reverse()});
  expect(same.context_version).toBe(active.context_version);
  expect(same.version).toBe(active.version);
});
