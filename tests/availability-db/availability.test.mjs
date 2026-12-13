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
const databaseName = 'planpal_dc014_' + randomUUID().replaceAll('-', '');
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

const windowAt = (day,start,end) => ({
  start_at: day + 'T' + start + ':00.000000Z', end_at: day + 'T' + end + ':00.000000Z',
});
const create = (owner,window,status=201) => request(owner,'POST','/availability',status,window);
const remove = (owner,id,status,version=1) => request(owner,'DELETE','/availability/'+id+'?expected_version='+version,status);
const list = (owner,from,to,status=200) => request(owner,'GET','/availability?from='+from+'&to='+to,status);
const version = async () => Number((await sql('SELECT schedule_version FROM user_profiles WHERE owner_id=$1',[a])).rows[0].schedule_version);

it('isolates owners, lists intersecting half-open windows and versions successful mutations only',async () => {
  const before = await version();
  const first = windowAt('2026-01-01','08:00','09:00');
  const second = windowAt('2026-01-01','09:00','10:00');
  const right = await create(a,second);
  const left = await create(a,first);
  expect(left).toMatchObject({ ...first,owner_id:a,version:1 });
  expect((await list(a,first.start_at,second.end_at)).items).toEqual([left,right]);
  expect((await list(a,'2026-01-01T08:30:00Z',second.start_at)).items).toEqual([left]);
  expect((await list(b,first.start_at,second.end_at)).items).toEqual([]);
  await create(b,first);
  expect((await remove(b,left.id,404)).error.code).toBe('NOT_FOUND');
  expect((await remove(a,left.id,409,2)).error.code).toBe('VERSION_CONFLICT');
  expect((await create(a,windowAt('2026-01-01','08:45','09:15'),409)).error.code).toBe('TIME_CONFLICT');
  expect(await version()).toBe(before+2);
  expect(await remove(a,left.id,204)).toBeUndefined();
  expect(await version()).toBe(before+3);
  await remove(a,left.id,404);
});

it('requires authenticated DC-002 UTC inputs and ordered endpoints',async () => {
  const interval = windowAt('2026-02-01','10:00','11:00');
  expect((await app.inject({method:'POST',url:'/api/v1/availability',payload:interval})).statusCode).toBe(401);
  for (const patch of [{ owner_id:b },{ start_at:'2026-02-01T10:00:00' },{ end_at:interval.start_at }]) {
    expect((await create(a,{...interval,...patch},422)).error.code).toBe('VALIDATION_ERROR');
  }
  await list(a,interval.end_at,interval.start_at,422);
});

it('accepts exactly one concurrent overlapping insert',async () => {
  const before = await version();
  const responses = await Promise.all(['08:00','08:30'].map(start =>
    send(a,'POST','/availability',windowAt('2026-03-01',start,'10:00'))));
  expect(responses.map(r => r.statusCode).sort()).toEqual([201,409]);
  expect(responses.find(r => r.statusCode===409).json().error.code).toBe('TIME_CONFLICT');
  expect(await version()).toBe(before+1);
});

it('preserves availability and task instants after timezone changes and validates 31 local days',async () => {
  const interval = { ...windowAt('2026-10-25','00:00','03:00'),start_at:'2026-10-25T00:00:00.123456Z' };
  const saved = await create(a,interval);
  const task = await request(a,'POST','/tasks',201,{ title:'Deadline',due_at:'2026-10-25T01:30:00.000Z' });
  const profile = await request(a,'GET','/me',200);
  await request(a,'PATCH','/me',200,{ expected_version:profile.version, timezone:'Europe/Berlin' });
  expect((await list(a,'2026-09-30T22:00:00Z','2026-10-31T23:00:00Z')).items).toEqual([saved]);
  expect(saved.start_at).toBe(interval.start_at);
  expect((await request(a,'GET','/tasks/'+task.id,200)).task.due_at).toBe(task.due_at);
  await list(a,'2026-09-30T22:00:00Z','2026-10-31T23:00:01Z',422);
  await list(a,'2026-02-28T23:00:00Z','2026-03-31T23:00:00Z',422);
});

it('keeps a saved block and its containing window while allowing adjacent deletion',async () => {
  const interval = windowAt('2026-06-01','09:00','10:00');
  const saved = await create(a,interval);
  const adjacent = await create(a,windowAt('2026-06-01','10:00','11:00'));
  const task = await request(a,'POST','/tasks',201,{title:'Reserved',duration_minutes:60});
  const block = (await sql(`INSERT INTO schedule_blocks(owner_id,task_id,start_at,end_at,source)
    VALUES ($1,$2,$3,$4,'manual') RETURNING *`,[a,task.id,interval.start_at,interval.end_at])).rows[0];
  const before = await version();
  expect((await remove(a,saved.id,409)).error.code).toBe('TIME_CONFLICT');
  expect(await version()).toBe(before);
  await remove(a,adjacent.id,204);
  expect((await sql('SELECT * FROM schedule_blocks WHERE id=$1',[block.id])).rows).toEqual([block]);
  expect((await list(a,interval.start_at,interval.end_at)).items).toEqual([saved]);
});

it('DC-010 classifies against actual DC-014 capacity and subtracts saved blocks',async () => {
  const now = new Date('2027-01-01T00:00:00Z');
  const due_at = '2027-01-06T00:00:00Z';
  const task = await request(a,'POST','/tasks',201,{title:'Practice calculus',goal_id:GOAL,duration_minutes:90,due_at});
  const provider = FakeProvider.returning(model());
  const ports = createClassificationPorts(db,{
    now: () => now, extractEvidence: input => classifyEvidence(input,{provider,config:testConfig}),
  });
  await create(a,windowAt('2027-01-02','08:00','10:00'));
  expect((await classifyTask(ports,a,task.id)).classification.quadrant).toBe('Q2');
  const other = await request(a,'POST','/tasks',201,{title:'Other',duration_minutes:60});
  await sql(`INSERT INTO schedule_blocks(owner_id,task_id,start_at,end_at,source)
    VALUES ($1,$2,'2027-01-02T08:00:00Z','2027-01-02T09:00:00Z','manual')`,[a,other.id]);
  const result = await classifyTask(ports,a,task.id);
  expect(result.outcome).toBe('classified');
  expect(result.classification.quadrant).toBe('Q1');
  expect(result.classification.reason_codes).toContain('urgency.capacity_warning');
  // Change availability after the real port reads it but before DC-010 saves.
  const racing = await classifyTask({
    ...ports,
    async saveClassification(...args) {
      await create(a,windowAt('2027-01-03','08:00','10:00'));
      return ports.saveClassification(...args);
    },
  },a,task.id);
  expect(racing.outcome).toBe('stale');
  expect((await classifyTask(ports,a,task.id)).classification.quadrant).toBe('Q2');
});
