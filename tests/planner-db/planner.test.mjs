import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { createProposal } from '../../apps/api/src/modules/domain/plans.ts';
let a,b;
const sessionId = randomUUID();
const databaseName = 'planpal_dc016_' + randomUUID().replaceAll('-', '');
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

it('stores exact input versions, ten-minute TTL, protected blocks and repeatable placements without schedule writes',async () => {
  const window = await available();
  const t = await task();
  const next = await task('Q2',{due_at:at('09:10')});
  const manual = await request(a,'POST','/schedule',201,{task_id:t.id,expected_task_version:t.version,
    expected_schedule_version:2,...slot('08:00','08:30')});
  const before = await saved();
  const p = await propose({replan_task_ids:[t.id]});
  expect(p).toMatchObject({owner_id:a,version:1,unchanged_blocks:[manual],
    placements:[{task_id:next.id,...slot('08:40','09:10')}],unplaced:[]});
  expect(p.input_versions).toEqual({profile:1,context:1,schedule:3,
    tasks:[t,next].map(({id,version}) => ({id,version})).sort((x,y) => x.id.localeCompare(y.id)),
    availability:[{id:window.id,version:window.version}]});
  const stored = (await sql(`SELECT input_versions,placements,expires_at-created_at=interval '10 minutes' AS ttl,
    expires_at=$2 AS matches FROM plan_proposals WHERE owner_id=$1 AND id=$3`,[a,p.expires_at,p.id])).rows[0];
  expect(stored).toEqual({input_versions:p.input_versions,placements:p.placements,ttl:true,matches:true});
  const again = await propose();
  expect(again.placements).toEqual(p.placements);
  expect(again.input_versions).toEqual(p.input_versions);
  expect(await saved()).toEqual(before);
});

it('rejects unauthenticated, foreign and invalid range requests without a proposal',async () => {
  const t = await task();
  expect((await app.inject({method:'POST',url:'/api/v1/plans',payload:{}})).statusCode).toBe(401);
  expect((await request(b,'POST','/plans',404,{replan_task_ids:[t.id]})).error.code).toBe('NOT_FOUND');
  for (const body of [{from:range.from},{...range,to:'2099-03-01T00:00:00Z'},{include_Q4:1}])
    expect((await request(a,'POST','/plans',422,body)).error.code).toBe('VALIDATION_ERROR');
  expect((await sql('SELECT id FROM plan_proposals WHERE owner_id IN ($1,$2)',[a,b])).rows).toEqual([]);
  expect((await request(b,'POST','/plans',200,{})).input_versions.tasks).toEqual([]);
});

it('provides fresh snapshots after priority and availability changes and leaves stale proposals intact',async () => {
  const t = await task('Q4');
  const old = await propose();
  expect(old.unplaced[0].reason).toBe('excluded_quadrant');
  expect((await propose({include_Q4:true})).unplaced[0].reason).toBe('no_availability');
  await available();
  await request(a,'PATCH','/tasks/'+t.id+'/priority',200,{expected_version:t.version,quadrant:'Q1'});
  const fresh = await propose();
  expect(fresh.input_versions.schedule).toBe(old.input_versions.schedule+1);
  expect(fresh.input_versions.tasks[0].version).toBe(t.version+1);
  expect(fresh.placements[0].task_id).toBe(t.id);
  expect((await sql('SELECT input_versions,unplaced FROM plan_proposals WHERE id=$1',[old.id])).rows[0])
    .toEqual({input_versions:old.input_versions,unplaced:old.unplaced});
  expect(await saved()).toEqual([]);
});

it('uses the injected local week, profile gap and expiry across DST and excludes stale priorities',async () => {
  await request(a,'PATCH','/me',200,{expected_version:1,timezone:'America/New_York',planning_gap_minutes:15});
  await request(a,'POST','/availability',201,{start_at:'2027-03-15T02:30:00Z',end_at:'2027-03-15T05:00:00Z'});
  await task();
  await task();
  await task();
  const stale = await task();
  // A stale automatic (policy-managed) result is excluded; a both-locked manual priority is not (see below).
  await sql(`UPDATE classifications SET stale=true,urgent_lock=false,source='evidence_policy' WHERE task_id=$1`,[stale.id]);
  const p = await db.transaction(client => createProposal(client,a,{},() => new Date('2027-03-14T12:00Z')));
  expect(p.input_versions).toMatchObject({profile:2,context:2});
  expect(p.expires_at).toBe('2027-03-14T12:10:00.000000Z');
  expect(p.placements.map(t => t.start_at)).toEqual(['2027-03-15T02:30:00.000000Z','2027-03-15T03:15:00.000000Z']);
  expect(p.unplaced.map(t => t.reason)).toEqual(['insufficient_contiguous_time','needs_clarification']);
});

it('keeps planning manual priorities after profile and title edits mark them stale',async () => {
  await available();
  const t = await task('Q1');
  const u = await task('Q1');
  // Both edits mark the manual rows stale; DC-011 never refreshes manual rows.
  const me = await request(a,'GET','/me',200);
  await request(a,'PATCH','/me',200,{expected_version:me.version,planning_gap_minutes:15});
  await request(a,'PATCH','/tasks/'+u.id,200,{expected_version:u.version,title:'Review again'});
  const rows = (await sql('SELECT stale,source FROM classifications WHERE task_id = ANY($1) ORDER BY task_id',[[t.id,u.id]])).rows;
  expect(rows).toEqual([{stale:true,source:'manual'},{stale:true,source:'manual'}]);
  const p = await propose();
  expect(p.placements.map(x => x.task_id).sort()).toEqual([t.id,u.id].sort());
  expect(p.unplaced).toEqual([]);
  expect(await saved()).toEqual([]);
});

it('previews only selected unlocked auto replacements and keeps incomplete tasks visible',async () => {
  await available();
  const t = await task();
  const missing = await task('Q2',{duration_minutes:null});
  const unknown = await task(null);
  await sql(`INSERT INTO schedule_blocks(owner_id,task_id,start_at,end_at,source,locked)
    VALUES ($1,$2,$3,$4,'auto',false)`,[a,t.id,at('12:00'),at('12:30')]);
  const before = await saved();
  expect((await propose()).unchanged_blocks[0].task_id).toBe(t.id);
  const p = await propose({replan_task_ids:[t.id.toUpperCase()]});
  expect(p.placements).toMatchObject([{task_id:t.id,...slot('08:00','08:30')}]);
  expect(p.unplaced).toMatchObject([{task_id:missing.id,reason:'missing_duration'},{task_id:unknown.id,reason:'needs_clarification'}]);
  expect(p.warnings[0]).toContain(JSON.parse(before[0].value).id);
  expect(await saved()).toEqual(before);
});

it('serializes concurrent previews with availability creation as complete before or after snapshots',async () => {
  await task();
  let pending;
  await db.transaction(async client => {
    await client.query('SELECT 1 FROM user_profiles WHERE owner_id=$1 FOR UPDATE',[a]);
    pending = Promise.all([propose(),propose(),available()]);
    const deadline = Date.now()+5000;
    while (Date.now()<deadline) {
      const { rows } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%user_profiles%FOR UPDATE%'`,[databaseName]);
      if (rows[0].waiting === 3) return;
      await new Promise(resolve => setTimeout(resolve,20));
    }
    throw new Error('Expected three concurrent owner lock waiters.');
  });
  const [first,second] = await pending;
  for (const p of [first,second]) {
    expect([[1,0,0],[2,1,1]]).toContainEqual([p.input_versions.schedule,p.input_versions.availability.length,p.placements.length]);
  }
  expect(await saved()).toEqual([]);
});
