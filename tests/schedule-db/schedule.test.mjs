import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { classifyEvidence } from '../../apps/api/src/modules/classification/adapter.ts';
import { classifyTask } from '../../apps/api/src/modules/classification/policy-service.ts';
import { createClassificationPorts } from '../../apps/api/src/modules/domain/classifications.ts';
import { FakeProvider, testConfig } from '../integration/classification/fakeProvider.ts';

const a = randomUUID(), b = randomUUID(), sessionId = randomUUID();
const databaseName = 'planpal_dc015_' + randomUUID().replaceAll('-', '');
const GOAL = randomUUID();
let admin, db, app, created;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('A loopback database is required.');
  admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  url.pathname = '/' + databaseName;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url.href }, windowsHide: true });
  expect(migration.status, String(migration.stderr)).toBe(0);
  db = new PostgresDatabase(url.href);
  app = createApp({ database: db, identity: { async verify(ownerId) {
    if (![a,b].includes(ownerId)) throw new Error('Unknown test identity.');
    return { ownerId, sessionId };
  } } });
  const profile = await request(a,'GET','/me',200);
  await request(a,'PATCH','/me',200,{ expected_version: profile.version, timezone: 'Europe/Istanbul',
    goals: [{ id: GOAL, title: 'Pass the calculus course', description: null, active: true }] });
});
afterAll(async () => {
  await app?.close();
  if (created) await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
  await admin?.end();
});

// --- helpers ---------------------------------------------------------------------------------
async function sql(text, params) { return db.transaction(client => client.query(text, params)); }
async function send(owner, method, path, payload) {
  return app.inject({ method, url: '/api/v1' + path, headers: { authorization: 'Bearer ' + owner }, payload });
}
async function request(owner, method, path, status, payload) {
  const response = await send(owner, method, path, payload);
  expect(response.statusCode, method + ' ' + path + ' ' + response.body).toBe(status);
  return response.body ? response.json() : undefined;
}
const unknown = { value: 'unknown', quotes: [], reason: '' };
const model = (patch = {}) => ({ critical_obligation: unknown, explicit_low_impact: unknown, time_sensitive_consequence: unknown,
  goal_matches: [], date_mentions: [], duration_mentions: [], questions: [], ...patch });

const at = (day,time) => `2027-01-${day}T${time}:00.000001Z`;
const slot = (day,start,end) => ({ start_at:at(day,start),end_at:at(day,end) });
const page = (day,owner=a,start='08:00',end='18:00') =>
  request(owner,'GET','/schedule?from='+at(day,start)+'&to='+at(day,end),200);
const version = async () => Number((await sql('SELECT schedule_version FROM user_profiles WHERE owner_id=$1',[a])).rows[0].schedule_version);
const windowFor = (day,start='08:00',end='18:00') => request(a,'POST','/availability',201,slot(day,start,end));
const task = (data={}) => request(a,'POST','/tasks',201,{ title:'Read notes',duration_minutes:60,...data });
const payload = (item,interval,v) => ({ task_id:item.id,expected_task_version:item.version,expected_schedule_version:v,...interval });
const book = async (item,interval,status=201) => request(a,'POST','/schedule',status,payload(item,interval,await version()));
const move = (block,v,changes) => ({ expected_version:block.version,expected_task_version:1,expected_schedule_version:v,...changes });
const remove = (owner,block,v,status) => request(owner,'DELETE',`/schedule/${block.id}?expected_version=${block.version}&expected_schedule_version=${v}`,status);
const snapshot = async id => (await sql(`
  SELECT row_to_json(t)::text AS task,row_to_json(b)::text AS block,p.schedule_version
  FROM tasks t JOIN schedule_blocks b ON b.task_id=t.id JOIN user_profiles p ON p.owner_id=t.owner_id
  WHERE t.id=$1`,[id])).rows;

// Hold the same owner row until two distinct PostgreSQL sessions are waiting.
async function race(start, codes = ['VERSION_CONFLICT']) {
  let pending;
  await db.transaction(async client => {
    await client.query('SELECT 1 FROM user_profiles WHERE owner_id=$1 FOR UPDATE',[a]);
    pending = Promise.all(start().map(response => Promise.resolve(response)));
    const deadline = Date.now()+5000;
    while (Date.now()<deadline) {
      const { rows } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%user_profiles%FOR UPDATE%'`,[databaseName]);
      if (rows[0].waiting===2) return;
      await new Promise(resolve => setTimeout(resolve,20));
    }
    throw new Error('Two concurrent owner lock waiters required');
  });
  const responses = await pending;
  expect(codes).toContain(responses.find(r => r.statusCode===409)?.json().error.code);
  return responses.map(r => r.statusCode).sort();
}

it('serializes overlapping creates and moves and allows exact adjacency',async () => {
  await windowFor(10);
  const tasks = [await task(),await task()];
  const v = await version();
  expect(await race(() => tasks.map(t => send(a,'POST','/schedule',payload(t,slot(10,'08:00','09:00'),v))))).toEqual([201,409]);
  const first = await page(10);
  expect(first.schedule_version).toBe(v+1);
  expect(first.items).toHaveLength(1);
  await book(tasks.find(t => t.id!==first.items[0].task_id),slot(10,'09:00','10:00'));
  const { items,schedule_version } = await page(10);
  expect((await page(10,a,'09:00','09:30')).items).toEqual([items[1]]);
  expect(await race(() => items.map(b => send(a,'PATCH','/schedule/'+b.id,
    move(b,schedule_version,slot(10,'11:00','12:00')))))).toEqual([200,409]);
  const after = await page(10);
  expect(after.schedule_version).toBe(v+3);
  expect(after.items[0]).toEqual(items.find(t => t.id===after.items[0].id));
  expect(after.items[1]).toMatchObject({ ...slot(10,'11:00','12:00'),version:2 });
});

it('rolls back failed moves and resizes byte for byte and commits valid duration changes together',async () => {
  await windowFor(11,'08:00','10:00');
  await windowFor(11,'10:00','12:00');
  const t = await task();
  await book(await task(),slot(11,'09:30','10:30'),409);
  const block = await book(t,slot(11,'08:00','09:00'));
  await book(await task(),slot(11,'09:00','10:00'));
  const before = await snapshot(t.id);
  expect(before).toHaveLength(1);
  // Each rejection must come from the rule it targets, so one rule cannot hide another.
  for (const [interval,reason] of [
    [slot(11,'08:30','09:30'),/overlaps another task/],
    [slot(11,'11:30','12:30'),/inside one availability window/],
    [slot(11,'09:30','10:30'),/inside one availability window/],
    [slot(11,'10:00','10:45'),/duration matching/],
  ]) {
    const error = await request(a,'PATCH','/schedule/'+block.id,409,move(block,await version(),interval));
    expect(error.error).toMatchObject({ code:'TIME_CONFLICT',message:expect.stringMatching(reason) });
    expect(await snapshot(t.id)).toEqual(before);
  }
  await book(t,slot(11,'10:00','11:00'),409);
  for (const duration_minutes of [90,null]) {
    await request(a,'PATCH','/tasks/'+t.id,409,{ expected_version:1,duration_minutes,title:'Rollback' });
    expect(await snapshot(t.id)).toEqual(before);
  }
  const v = await version();
  const updated = await request(a,'PATCH','/tasks/'+t.id,200,{ expected_version:1,duration_minutes:30 });
  expect(updated).toMatchObject({ version:2,duration_minutes:30 });
  expect((await page(11)).items[0]).toEqual({ ...block,version:2,end_at:at(11,'08:30') });
  expect(await version()).toBe(v+1);
});

it('requires explicit late acknowledgment without bypassing availability or overlap',async () => {
  await windowFor(12);
  const t = await task({ due_at:at(12,'09:00') });
  const late = slot(12,'09:00','10:00');
  await book(t,late,409);
  const block = await book(t,slot(12,'08:00','09:00'));
  await request(a,'PATCH','/tasks/'+t.id,409,{ expected_version:1,duration_minutes:61 });
  const patch = changes => move(block,blockSchedule,{ ...late,...changes });
  const blockSchedule = await version();
  await request(a,'PATCH','/schedule/'+block.id,409,patch({ late_acknowledged:false }));
  await request(a,'PATCH','/schedule/'+block.id,200,patch({ late_acknowledged:true }));
  await remove(a,{...block,version:2},await version(),204);
  await book(t,{ ...late,late_acknowledged:true });
  await book(await task(),{ ...late,late_acknowledged:true },409);
  await book(await task(),{ ...slot(12,'17:30','18:30'),late_acknowledged:true },409);
  // An acknowledged late block can be shortened through task PATCH (no acknowledgment field there),
  // but not extended past its acknowledged end.
  const shortened = await request(a,'PATCH','/tasks/'+t.id,200,{ expected_version:1,duration_minutes:30 });
  expect((await page(12)).items.find(b => b.task_id===t.id)).toMatchObject({ start_at:at(12,'09:00'),end_at:at(12,'09:30') });
  const longer = await request(a,'PATCH','/tasks/'+t.id,409,{ expected_version:shortened.version,duration_minutes:90 });
  expect(longer.error.message).toMatch(/Acknowledge scheduling after the deadline/);
});

it('a resize racing a new block in the same slot: exactly one wins, never an overlap',async () => {
  await windowFor(25,'08:00','12:00');
  const x = await task();
  await book(x,slot(25,'08:00','09:00'));
  const y = await task();
  const v = await version();
  const statuses = await race(() => [
    send(a,'PATCH','/tasks/'+x.id,{ expected_version:x.version,duration_minutes:120 }),
    send(a,'POST','/schedule',payload(y,slot(25,'09:00','10:00'),v)),
  // Resize first: the create's schedule version is stale (VERSION_CONFLICT).
  // Create first: the resize fails the interval recheck under the lock (TIME_CONFLICT).
  ],['VERSION_CONFLICT','TIME_CONFLICT']);
  expect(statuses[1]).toBe(409);
  expect([200,201]).toContain(statuses[0]);
  expect(await version()).toBe(v+1);
  const { items } = await page(13);
  for (let i = 1; i < items.length; i++) expect(Date.parse(items[i].start_at)).toBeGreaterThanOrEqual(Date.parse(items[i-1].end_at));
});

it('rejects foreign resources and stale task, schedule and block versions, unschedules without deleting',async () => {
  await windowFor(13);
  const t = await task();
  const interval = slot(13,'09:00','10:00');
  const v = await version();
  await request(b,'POST','/schedule',404,payload(t,interval,1));
  await request(a,'POST','/schedule',409,payload({...t,version:2},interval,v));
  const block = await book(t,interval);
  expect(block).toMatchObject({ ...interval,locked:true,source:'manual',version:1 });
  expect((await page(13,b)).items).toEqual([]);
  await request(b,'PATCH','/schedule/'+block.id,404,move(block,1,{ locked:false }));
  await remove(b,block,1,404);
  for (const stale of [{expected_version:2},{expected_task_version:2},{expected_schedule_version:v}]) {
    const error = await request(a,'PATCH','/schedule/'+block.id,409,move(block,v+1,{ locked:false,...stale }));
    expect(error.error.code).toBe('VERSION_CONFLICT');
  }
  const unlocked = await request(a,'PATCH','/schedule/'+block.id,200,move(block,v+1,{ locked:false }));
  expect(unlocked).toEqual({ ...block,locked:false,version:2 });
  await remove(a,block,v+2,409);
  await remove(a,unlocked,v+1,409);
  await remove(a,unlocked,v+2,204);
  expect(await version()).toBe(v+3);
  expect(await request(a,'GET','/tasks/'+t.id,200)).toMatchObject({ task:{id:t.id},block:null });
});

it('retains the exact block on completion and reopening and deletes both atomically',async () => {
  await windowFor(14);
  const t = await task();
  const saved = await book(t,slot(14,'09:00','10:00'));
  expect((await request(a,'GET','/tasks/'+t.id,200)).block).toEqual(saved);
  const [before] = await snapshot(t.id);
  for (const [expected_version,status] of [[1,'completed'],[2,'open']]) {
    const result = await request(a,'PATCH','/tasks/'+t.id,200,{expected_version,status});
    expect(Boolean(result.completed_at)).toBe(status==='completed');
    expect((await snapshot(t.id))[0].block).toBe(before.block);
  }
  await request(a,'DELETE','/tasks/'+t.id+'?expected_version=1',409);
  expect((await snapshot(t.id))[0].block).toBe(before.block);
  const original = await snapshot(t.id);
  await sql(`
    CREATE FUNCTION fail_delete() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN RAISE EXCEPTION 'injected task deletion failure'; END; $body$;
    CREATE TRIGGER reject_delete BEFORE DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION fail_delete()
  `);
  try {
    await request(a,'DELETE','/tasks/'+t.id+'?expected_version=3',500);
    expect(await snapshot(t.id)).toEqual(original);
  } finally {
    await sql('DROP TRIGGER reject_delete ON tasks; DROP FUNCTION fail_delete()');
  }
  await request(a,'DELETE','/tasks/'+t.id+'?expected_version=3',204);
  expect(await version()).toBe(Number(before.schedule_version)+1);
  await request(a,'GET','/tasks/'+t.id,404);
  expect((await page(14)).items).toEqual([]);
});

it('invalidates an in-flight classification when the schedule changes',async () => {
  await windowFor(15);
  const t = await task({ goal_id:GOAL,due_at:at(16,'12:00') });
  const other = await task();
  const provider = FakeProvider.returning(model());
  const ports = createClassificationPorts(db,{
    now: () => new Date('2027-01-11T00:00:00Z'), extractEvidence: input => classifyEvidence(input,{provider,config:testConfig}),
  });
  const result = await classifyTask({
    ...ports,
    async saveClassification(...args) {
      await book(other,slot(15,'08:00','09:00'));
      return ports.saveClassification(...args);
    },
  },a,t.id);
  expect(result.outcome).toBe('stale');
});
