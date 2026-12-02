import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { registerIdentity } from '../../apps/api/src/modules/identity/boundary.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { ownsResource } from '../../apps/api/src/modules/identity/ownership.ts';

const a = '10000000-0000-4000-8000-000000000001';
const b = '10000000-0000-4000-8000-000000000002';
const identity = id => ({ ownerId: id, sessionId: '90000000-0000-4000-8000-000000000001' });
const name = `planpal_dc003_${randomBytes(8).toString('hex')}`;
let admin, pool, app, created = false;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('A loopback DATABASE_URL is required.');
  admin = new pg.Client({ connectionString: url.href }); await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`); created = true;
  url.pathname = `/${name}`;
  const run = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url.href }, encoding: 'utf8', windowsHide: true });
  expect(run.status, 'Upstream migrations must succeed').toBe(0);
  pool = new pg.Pool({ connectionString: url.href });
  await pool.query(readFileSync('db/fixtures/dc002.sql', 'utf8'));
  await pool.query("INSERT INTO tasks(id,owner_id,title) VALUES('00000000-0000-0000-0000-000000000000',$1,'Nil UUID ownership fixture')", [a]);
  await pool.query("INSERT INTO plan_proposals(id,owner_id,input_versions,placements,unplaced) VALUES('70000000-0000-4000-8000-000000000001',$1,'{}','[]','[]')", [a]);
  await pool.query("INSERT INTO command_drafts(id,owner_id,clarification_questions) VALUES('80000000-0000-4000-8000-000000000001',$1,'[{\"id\":\"intent\",\"question\":\"What would you like to do?\"}]')", [a]);
  const database = new PostgresDatabase(url.href);
  app = Fastify();
  registerIdentity(app, { async verify(token) { if (![a,b].includes(token)) throw new Error(); return identity(token); } }, [], database);
  app.addHook('onClose', () => database.close());
  // Harness routes exercise the production identity/ownership hooks. These do
  // not implement, or claim acceptance of, later task/plan/command CRUD tickets.
  for (const kind of ['tasks', 'lists', 'availability', 'schedule', 'plans', 'commands']) {
    for (const method of ['GET','PATCH','DELETE']) app.route({ method, url: `/api/v1/${kind}/:id`, handler: async () => ({ authorized: true }) });
  }
  app.post('/api/v1/schedule', async () => ({ authorized: true }));
  app.patch('/api/v1/commands/80000000-0000-4000-8000-000000000001/references', async () => ({ authorized: true }));
  app.post('/api/v1/plans', async () => ({ authorized: true }));
  app.get('/api/v1/tasks', async () => ({ authorized: true }));
  await app.ready();
});
afterAll(async () => {
  await app?.close(); await pool?.end();
  // Let PostgreSQL wait for the closed pools to disconnect without terminating their sessions.
  if (created) await admin.query(`DROP DATABASE "${name}"`);
  await admin?.end();
});
describe('DC-003 real PostgreSQL ownership boundary (test-only handler harness)', () => {
  const cases = [
    ['tasks', '20000000-0000-4000-8000-000000000001'],
    ['tasks', '00000000-0000-0000-0000-000000000000'],
    ['lists', '40000000-0000-4000-8000-000000000001'],
    ['availability', '50000000-0000-4000-8000-000000000001'],
    ['schedule', '60000000-0000-4000-8000-000000000001'],
    ['plans', '70000000-0000-4000-8000-000000000001'],
    ['commands', '80000000-0000-4000-8000-000000000001'],
  ];
  for (const [kind, id] of cases) {
    it(`looks up ${kind} using verified owner and resource ID together`, async () => {
      expect(await ownsResource(pool, identity(a), kind, id)).toBe(true);
      expect(await ownsResource(pool, identity(b), kind, id)).toBe(false);
    });
    for (const method of ['GET','PATCH','DELETE']) it(`blocks B at the ${method} ${kind} boundary before its handler runs`, async () => {
      const own = await app.inject({ method, url: `/api/v1/${kind}/${id}`, headers: { authorization: `Bearer ${a}` } });
      const foreign = await app.inject({ method, url: `/api/v1/${kind}/${id}`, headers: { authorization: `Bearer ${b}` } });
      const missing = await app.inject({ method, url: `/api/v1/${kind}/90000000-0000-4000-8000-000000000099`, headers: { authorization: `Bearer ${b}` } });
      expect(own.statusCode).toBe(200); expect(foreign.statusCode).toBe(404); expect(missing.statusCode).toBe(404);
      expect(foreign.json().error.message).toBe(missing.json().error.message);
    });
  }
  it('cannot bypass the resource boundary by URL encoding a UUID', async () => {
    const response = await app.inject({ url: '/api/v1/tasks/%32' + '0000000-0000-4000-8000-000000000001', headers: { authorization: `Bearer ${b}` } });
    expect(response.statusCode).toBe(404);
  });
  it('checks ownership on an encoded API prefix after verified sign-in', async () => {
    const id = '20000000-0000-4000-8000-000000000001';
    for (const prefix of ['/%61pi/v1', '/api/%761']) {
      const own = await app.inject({ url: `${prefix}/tasks/${id}`, headers: { authorization: `Bearer ${a}` } });
      const other = await app.inject({ url: `${prefix}/tasks/${id}`, headers: { authorization: `Bearer ${b}` } });
      expect(own.statusCode).toBe(200);
      expect(other.statusCode).toBe(404);
    }
  });
  for (const [name, method, url, payload] of [
    ['a foreign task in a schedule request', 'POST', '/api/v1/schedule', {task_id:'20000000-0000-4000-8000-000000000007'}],
    ['a foreign task nested in a command payload', 'PATCH', '/api/v1/commands/80000000-0000-4000-8000-000000000001/references', {edited_payload:{task_id:'20000000-0000-4000-8000-000000000007'}}],
    ['a foreign task in a replan array', 'POST', '/api/v1/plans', {replan_task_ids:['20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000007']}],
    ['a foreign list query filter', 'GET', '/api/v1/tasks?list_id=40000000-0000-4000-8000-000000000002', undefined],
  ]) it(`rejects ${name} before the test handler`, async () => {
    const response = await app.inject({method,url,...(payload ? {payload}:{}),headers:{authorization:`Bearer ${a}`}});
    expect(response.statusCode).toBe(404);
  });
  it('accepts owned nested references, rejects malformed UUIDs, and allows nullable goal links', async () => {
    const request = payload => app.inject({method:'POST',url:'/api/v1/schedule',payload,headers:{authorization:`Bearer ${a}`}});
    expect((await request({task_id:'20000000-0000-4000-8000-000000000001',goal_id:null})).statusCode).toBe(200);
    expect((await request({task_id:'not-a-uuid'})).statusCode).toBe(422);
  });
});
