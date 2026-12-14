import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { applyPlan } from '../../apps/api/src/modules/domain/apply-plan.ts';
let a,b;
const sessionId = randomUUID();
const databaseName = 'planpal_dc017_' + randomUUID().replaceAll('-', '');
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

beforeEach(async () => {
  a = randomUUID();
  b = randomUUID();
  await request(a,'GET','/me',200);
});
const at = time => '2099-01-07T' + time + ':00.000001Z';
const slot = (start,end) => ({start_at:at(start),end_at:at(end)});
const range = {from:at('08:00'),to:at('15:00')};
const propose = (patch = {}) => request(a,'POST','/plans',200,{...range,...patch});
const available = () => request(a,'POST','/availability',201,slot('08:00','14:00'));
async function task(quadrant = 'Q1', extra = {}) {
  const t = await request(a,'POST','/tasks',201,{title:'Review',duration_minutes:30,...extra});
  if (!quadrant) return t;
  await request(a,'PATCH','/tasks/'+t.id+'/priority',200,{expected_version:t.version,quadrant});
  return {...t,version:t.version+1};
}
const saved = async () => (await sql('SELECT row_to_json(b)::text AS value FROM schedule_blocks b WHERE owner_id=$1 ORDER BY id',[a])).rows;

const path = p => '/plans/'+p.id+'/apply';
const body = (p,patch = {}) => ({expected_version:p.version,idempotency_key:'retry-1',
  selected_placement_ids:p.placements.map(x => x.id),...patch});
const apply = (p,status = 200,patch) => request(a,'POST',path(p),status,body(p,patch));
const state = async () => (await sql(`SELECT schedule_version::int AS version,
  (SELECT count(*)::int FROM execution_records WHERE owner_id=$1) AS records
  FROM user_profiles WHERE owner_id=$1`,[a])).rows[0];
async function batch() {
  await available();
  await task();
  await task('Q2');
  const p = await propose();
  expect(p.placements).toHaveLength(2);
  return p;
}
async function untouched() {
  expect(await saved()).toEqual([]);
  expect(await state()).toEqual({version:2,records:0});
}
const timed = (p,when) => db.transaction(client => applyPlan(client,a,p.id,body(p),() => new Date(when)));

it('returns persisted IDs and replays a canonical selection even after expiry',async () => {
  const p = await batch();
  const result = await apply(p);
  expect(result).toMatchObject({proposal_id:p.id,schedule_version:3,
    blocks:p.placements.map(({task_id,start_at,end_at}) => ({task_id,start_at,end_at,source:'auto',locked:false}))});
  expect((await saved()).map(row => JSON.parse(row.value).id).sort()).toEqual(result.blocks.map(x => x.id).sort());
  expect(await apply(p)).toEqual(result);
  expect(await apply(p,200,{selected_placement_ids:body(p).selected_placement_ids.reverse()})).toEqual(result);
  expect(await timed(p,p.expires_at)).toEqual(result);
  expect(await state()).toEqual({version:3,records:1});
  expect(await saved()).toHaveLength(2);
});

it('rejects key reuse across selections, versions and proposals',async () => {
  const p = await batch();
  const other = await propose();
  await apply(p);
  const before = await saved();
  for (const response of [await apply(p,409,{selected_placement_ids:[p.placements[0].id]}),
    await apply(p,409,{expected_version:2}),await apply(other,409)]) {
    expect(response.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  }
  expect(await saved()).toEqual(before);
  expect(await state()).toEqual({version:3,records:1});
});

it('checks ownership, schema, membership and proposal version before saving only the selection',async () => {
  const p = await batch();
  expect((await request(b,'POST',path(p),404,body(p))).error.code).toBe('NOT_FOUND');
  expect((await apply(p,422,{owner_id:b})).error.code).toBe('VALIDATION_ERROR');
  expect((await apply(p,422,{selected_placement_ids:[p.placements[0].id,randomUUID()]})).error.code).toBe('VALIDATION_ERROR');
  expect((await apply(p,409,{expected_version:2})).error.code).toBe('VERSION_CONFLICT');
  await untouched();
  const selected = p.placements[1];
  const result = await apply(p,200,{selected_placement_ids:[selected.id]});
  expect(result.blocks).toMatchObject([{task_id:selected.task_id}]);
  expect(await saved()).toHaveLength(1);
});

it('rejects at the exact TTL boundary with an injected clock',async () => {
  const p = await batch();
  await expect(timed(p,p.expires_at)).rejects.toMatchObject({status:409,code:'EXPIRED_PROPOSAL'});
  await untouched();
});

it.each([
  ['window version','UPDATE availability SET version=version+1 WHERE owner_id=$1'],
  ['removed window','DELETE FROM availability WHERE owner_id=$1'],
  ['task','UPDATE tasks SET version=version+1 WHERE owner_id=$1 AND id=$2'],
  ['profile','UPDATE user_profiles SET version=version+1 WHERE owner_id=$1'],
  ['context','UPDATE user_profiles SET context_version=context_version+1 WHERE owner_id=$1'],
  ['schedule','UPDATE user_profiles SET schedule_version=schedule_version+1 WHERE owner_id=$1'],
])('rejects an isolated stale %s dependency',async (kind,query) => {
  const p = await batch();
  expect((await sql(query,kind==='task' ? [a,p.placements[1].task_id] : [a])).rowCount).toBe(1);
  const before = await state();
  const patch = kind==='task' ? {selected_placement_ids:[p.placements[0].id]} : {};
  expect((await apply(p,409,patch)).error.code).toBe('STALE_PROPOSAL');
  expect(await saved()).toEqual([]);
  expect(await state()).toEqual(before);
});

it('rolls back the first write when the second deadline fails and leaves the key usable',async () => {
  const p = await batch();
  const id = p.placements[1].task_id;
  await sql('UPDATE tasks SET due_at=$2 WHERE id=$1',[id,at('08:45')]);
  expect((await apply(p,409)).error.code).toBe('TIME_CONFLICT');
  await untouched();
  await sql('UPDATE tasks SET due_at=NULL WHERE id=$1',[id]);
  expect((await apply(p)).blocks).toHaveLength(2);
});

it('detects classification-only quadrant changes and accepts stale fully locked priorities',async () => {
  const p = await batch();
  await sql("UPDATE classifications SET urgent=true,quadrant='Q1',stale=true WHERE task_id=$1",[p.placements[1].task_id]);
  expect((await apply(p,409)).error.code).toBe('STALE_PROPOSAL');
  await untouched();
  await sql("UPDATE classifications SET urgent=false,quadrant='Q2' WHERE task_id=$1",[p.placements[1].task_id]);
  expect((await apply(p)).blocks).toHaveLength(2);
});

it('moves only selected unlocked auto blocks and protects manual and locked rows',async () => {
  await available();
  const ids = [(await task()).id,(await task()).id];
  for (const [i,id] of ids.entries()) {
    await sql(`INSERT INTO schedule_blocks(owner_id,task_id,start_at,end_at,source,locked)
      VALUES ($1,$2,$3,$4,'auto',false)`,[a,id,at((11+i)+':00'),at((11+i)+':30')]);
  }
  const p = await propose({replan_task_ids:ids});
  expect(p.placements).toHaveLength(2);
  const patch = {selected_placement_ids:[ids[0]]};
  for (const [source,locked] of [['manual',false],['auto',true]]) {
    await sql('UPDATE schedule_blocks SET source=$2,locked=$3 WHERE task_id=$1',[ids[0],source,locked]);
    const before = await saved();
    expect((await apply(p,409,patch)).error.code).toBe('STALE_PROPOSAL');
    expect(await saved()).toEqual(before);
  }
  await sql('UPDATE schedule_blocks SET locked=false WHERE task_id=$1',[ids[0]]);
  const [first,second] = ids;
  const old = (await saved()).map(row => JSON.parse(row.value));
  const result = await apply(p,200,patch);
  expect(result.blocks).toMatchObject([{id:old.find(x => x.task_id===first).id,version:2,
    start_at:p.placements.find(x => x.task_id===first).start_at}]);
  expect((await saved()).map(row => JSON.parse(row.value))).toContainEqual(old.find(x => x.task_id===second));
});

async function race(start) {
  let pending;
  await db.transaction(async client => {
    await client.query('SELECT 1 FROM user_profiles WHERE owner_id=$1 FOR UPDATE',[a]);
    pending = Promise.all(start());
    const deadline = Date.now()+5000;
    while (Date.now()<deadline) {
      const { rows } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%user_profiles%FOR UPDATE%'`,[databaseName]);
      if (rows[0].waiting === 2) return;
      await new Promise(resolve => setTimeout(resolve,20));
    }
    throw new Error('Expected two concurrent owner lock waiters.');
  });
  return pending;
}

it('serializes concurrent retries to one durable batch',async () => {
  const p = await batch();
  const [one,two] = await race(() => [apply(p),apply(p)]);
  expect(one).toEqual(two);
  expect(await saved()).toHaveLength(2);
  expect(await state()).toEqual({version:3,records:1});
});

it('allows only one competing application with different keys',async () => {
  const p = await batch();
  const results = await race(() => ['one','two'].map(idempotency_key => send(a,'POST',path(p),body(p,{idempotency_key}))));
  expect(results.map(r => r.statusCode).sort()).toEqual([200,409]);
  expect(results.find(r => r.statusCode===409).json().error.code).toBe('STALE_PROPOSAL');
  expect(await saved()).toHaveLength(2);
  expect(await state()).toEqual({version:3,records:1});
});

it('serializes an overlapping manual write against the entire batch',async () => {
  const t = await task(null);
  const p = await batch();
  const [auto,manual] = await race(() => [send(a,'POST',path(p),body(p)),
    send(a,'POST','/schedule',{task_id:t.id,expected_task_version:t.version,expected_schedule_version:2,...slot('08:40','09:10')})]);
  const won = auto.statusCode===200;
  expect([auto.statusCode,manual.statusCode]).toEqual(won ? [200,409] : [409,201]);
  expect((won ? manual : auto).json().error.code).toBe(won ? 'VERSION_CONFLICT' : 'STALE_PROPOSAL');
  const rows = (await saved()).map(row => JSON.parse(row.value));
  expect(rows.map(r => r.task_id).sort()).toEqual(won ? p.placements.map(x => x.task_id).sort() : [t.id]);
  expect(await state()).toEqual({version:3,records:won ? 1 : 0});
});

it('rechecks the current gap between selected placements even without a version bump',async () => {
  const p = await batch();
  await sql('UPDATE user_profiles SET planning_gap_minutes=11 WHERE owner_id=$1',[a]);
  expect((await apply(p,409)).error.code).toBe('TIME_CONFLICT');
  await untouched();
});

it('records an empty selection as a replayable no-op',async () => {
  const p = await batch();
  const empty = {selected_placement_ids:[]};
  const result = await apply(p,200,empty);
  expect(result).toEqual({proposal_id:p.id,blocks:[],schedule_version:2});
  expect(await apply(p,200,empty)).toEqual(result);
  expect(await saved()).toEqual([]);
  expect(await state()).toEqual({version:2,records:1});
});

it('rejects a start earlier than the proposal generation time',async () => {
  const p = await batch();
  await sql(`UPDATE plan_proposals SET created_at=$2,expires_at=$2::timestamptz + interval '10 minutes'
    WHERE id=$1`,[p.id,at('08:01')]);
  await expect(timed(p,at('08:02'))).rejects.toMatchObject({status:409,code:'STALE_PROPOSAL'});
  await untouched();
});

it('applies a plan-now preview whose first start is the generation time',async () => {
  const iso = ms => new Date(Math.floor(ms / 60000) * 60000).toISOString();
  const now = Date.now();
  const window = {start_at:iso(now - 3600000),end_at:iso(now + 3 * 3600000)};
  await request(a,'POST','/availability',201,window);
  await task();
  const p = await request(a,'POST','/plans',200,{from:window.start_at,to:window.end_at});
  expect(p.placements).toHaveLength(1);
  expect(Date.parse(p.placements[0].start_at)).toBeLessThanOrEqual(Date.now());
  const result = await apply(p);
  expect(result.blocks).toHaveLength(1);
  expect(await state()).toEqual({version:3,records:1});
});

it('reports expiry before a stale dependency',async () => {
  const p = await batch();
  await sql('UPDATE user_profiles SET version=version+1 WHERE owner_id=$1',[a]);
  await expect(timed(p,p.expires_at)).rejects.toMatchObject({status:409,code:'EXPIRED_PROPOSAL'});
});
