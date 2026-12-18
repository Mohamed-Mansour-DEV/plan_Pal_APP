import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';

const a = randomUUID(), b = randomUUID(), sessionId = randomUUID();
const databaseName = 'planpal_domain_' + randomUUID().replaceAll('-', '');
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
  expect(migration.status).toBe(0);
  db = new PostgresDatabase(url.href);
  app = createApp({ database: db, identity: { async verify(ownerId) {
    if (![a,b].includes(ownerId)) throw new Error('Unknown test identity.');
    return { ownerId, sessionId };
  } } });
});
afterAll(async () => {
  await app?.close();
  if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
  await admin?.end();
});
async function request(owner, method, path, status, payload) {
  const response = await app.inject({ method, url: '/api/v1' + path, headers: { authorization: 'Bearer ' + owner }, payload });
  expect(response.statusCode, method + ' ' + path + ' ' + response.body).toBe(status);
  return response.body ? response.json() : undefined;
}

it('runs real task CRUD with isolation, stable paging and no paid job', async () => {
  await request(a,'POST','/tasks',422,{title:'  '});
  const task = await request(a,'POST','/tasks',201,{title:'Isolation test'});
  expect(task.classification_status).toBe('manual_required');
  const path = '/tasks/' + task.id;
  await request(b,'GET',path,404);
  await request(b,'PATCH',path,404,{expected_version:task.version,title:'Foreign change'});
  await request(b,'DELETE',path+'?expected_version=1',404);
  const detail = await request(a,'GET',path,200);
  expect(detail.task).toEqual(task);
  const done = await request(a,'PATCH',path,200,{expected_version:task.version,status:'completed'});
  expect(done.completed_at).toBeTruthy();
  await request(a,'PATCH',path,409,{expected_version:task.version,status:'open'});
  const reopened = await request(a,'PATCH',path,200,{expected_version:done.version,status:'open'});
  expect(reopened.completed_at).toBeNull();
  await request(a,'POST','/tasks',201,{title:'Isolation test two'});
  const page = await request(a,'GET','/tasks?status=open&q=isolation&limit=1',200);
  const next = await request(a,'GET','/tasks?status=open&q=isolation&limit=1&cursor='+page.nextCursor,200);
  expect(next.items[0].id).not.toBe(page.items[0].id);
  expect(next.nextCursor).toBeNull();
  expect((await request(b,'GET','/tasks?q=isolation',200)).items).toEqual([]);
  await request(a,'DELETE',path+'?expected_version='+reopened.version,204);
  await request(a,'GET',path,404);
  expect(await db.transaction(async client => (await client.query('SELECT 1 FROM jobs WHERE owner_id=$1',[a])).rowCount)).toBe(0);
});

it('atomically reassigns an owned list and preserves Inbox', async () => {
  const inbox = (await request(a,'GET','/lists',200)).items.find(item => item.is_inbox);
  const list = await request(a,'POST','/lists',201,{name:'Project'});
  const moved = await request(a,'POST','/tasks',201,{title:'Move me',list_id:list.id});
  await request(b,'POST','/tasks',404,{title:'Foreign list',list_id:list.id});
  await request(a,'DELETE','/lists/'+inbox.id+'?expected_version='+inbox.version,422);
  await request(a,'DELETE','/lists/'+list.id+'?expected_version='+list.version,422);
  await request(a,'DELETE','/lists/'+list.id+'?expected_version='+list.version+'&target_list_id='+inbox.id+'&expected_target_version='+inbox.version,204);
  const detail = await request(a,'GET','/tasks/'+moved.id,200);
  expect(detail.task.list_id).toBe(inbox.id);
  expect(detail.task.version).toBe(moved.version+1);
});

it('rejects version-only edits, null task lists, and invalid page sizes', async () => {
  const list = await request(a,'POST','/lists',201,{name:'Validation list'});
  const task = await request(a,'POST','/tasks',201,{title:'Validation task',list_id:list.id});
  await request(a,'PATCH','/lists/'+list.id,422,{expected_version:list.version});
  await request(a,'PATCH','/tasks/'+task.id,422,{expected_version:task.version});
  await request(a,'PATCH','/tasks/'+task.id,422,{expected_version:task.version,list_id:null});
  await request(a,'POST','/tasks',422,{title:'Null list',list_id:null});
  expect((await request(a,'GET','/tasks/'+task.id,200)).task).toEqual(task);
  expect((await request(a,'GET','/lists',200)).items).toContainEqual(list);
  for (const limit of ['-1','0','1.5','51']) {
    await request(a,'GET','/tasks?limit='+limit,422);
  }
  await request(a,'GET','/tasks?limit=50',200);
});

it('rejects a goal from another account on create and edit', async () => {
  const profile = await request(b,'GET','/me',200);
  const goal = { id:randomUUID(), title:'Private goal', description:null, active:true };
  await request(b,'PATCH','/me',200,{expected_version:profile.version,goals:[goal]});
  const own = await request(b,'POST','/tasks',201,{title:'Own goal',goal_id:goal.id});
  expect(own.goal_id).toBe(goal.id);
  await request(a,'POST','/tasks',404,{title:'Foreign goal',goal_id:goal.id});
  const task = await request(a,'POST','/tasks',201,{title:'Keep original goal'});
  await request(a,'PATCH','/tasks/'+task.id,404,{expected_version:task.version,goal_id:goal.id});
  expect((await request(a,'GET','/tasks/'+task.id,200)).task).toEqual(task);
});

it('accepts only one of two concurrent edits with the same version', async () => {
  const item = await request(a,'POST','/tasks',201,{title:'Concurrent edit'});
  const responses = await Promise.all(['First edit','Second edit'].map(title => app.inject({
    method:'PATCH', url:'/api/v1/tasks/'+item.id,
    headers:{authorization:'Bearer '+a}, payload:{title, expected_version:item.version},
  })));
  expect(responses.map(result => result.statusCode).sort()).toEqual([200,409]);
  const current = await request(a,'GET','/tasks/'+item.id,200);
  expect(current.task.version).toBe(item.version+1);
  expect(current.task.title).toBe(responses.find(result => result.statusCode === 200).json().title);
});

it('versions list reorder and archive, and rejects reassignment to a stale or archived list', async () => {
  const source = await request(a,'POST','/lists',201,{name:'Source',sort_order:10});
  const target = await request(a,'POST','/lists',201,{name:'Destination',sort_order:20});
  const item = await request(a,'POST','/tasks',201,{title:'Reassignment check',list_id:source.id});
  const edited = await request(a,'PATCH','/lists/'+target.id,200,{
    expected_version:target.version,name:'Renamed',sort_order:1,archived_at:'2026-12-01T09:00:00Z',
  });
  expect(edited).toMatchObject({name:'Renamed',sort_order:1,version:target.version+1});
  await request(b,'PATCH','/lists/'+target.id,404,{expected_version:edited.version,name:'Foreign edit'});
  await request(a,'POST','/tasks',422,{title:'Archived target',list_id:target.id});
  const url = '/lists/'+source.id+'?expected_version='+source.version+'&target_list_id='+target.id+'&expected_target_version=';
  await request(a,'DELETE',url+target.version,409);
  await request(a,'DELETE',url+edited.version,422);
  expect((await request(a,'GET','/tasks/'+item.id,200)).task.list_id).toBe(source.id);
  const restored = await request(a,'PATCH','/lists/'+target.id,200,{expected_version:edited.version,archived_at:null});
  const lists = (await request(a,'GET','/lists',200)).items;
  expect(lists.findIndex(list=>list.id===target.id)).toBeLessThan(lists.findIndex(list=>list.id===source.id));
  await request(a,'DELETE',url+restored.version,204);
  expect((await request(a,'GET','/tasks/'+item.id,200)).task.list_id).toBe(target.id);
});

it('uses the persisted Inbox and cascades an existing schedule row with task deletion', async () => {
  const item = await request(b,'POST','/tasks',201,{title:'Scheduled manually'});
  const inbox = (await request(b,'GET','/lists',200)).items.find(list=>list.is_inbox);
  expect(item.list_id).toBe(inbox.id);
  await db.transaction(client=>client.query(
    "INSERT INTO schedule_blocks(owner_id,task_id,start_at,end_at,source) VALUES ($1,$2,$3,$4,'manual')",
    [b,item.id,'2026-12-10T12:00:00Z','2026-12-10T13:00:00Z'],
  ));
  expect((await request(b,'GET','/tasks/'+item.id,200)).block.task_id).toBe(item.id);
  await request(b,'DELETE','/tasks/'+item.id+'?expected_version='+item.version,204);
  await db.transaction(async client=>{
    for (const table of ['classifications','schedule_blocks']) {
      expect((await client.query(`SELECT 1 FROM ${table} WHERE owner_id=$1 AND task_id=$2`,[b,item.id])).rowCount).toBe(0);
    }
  });
});

it('can list and open a legacy task without an existing classification', async () => {
  await request(a,'GET','/lists',200);
  const id = randomUUID();
  await db.transaction(client=>client.query('INSERT INTO tasks(id,owner_id,title) VALUES ($1,$2,$3)',[id,a,'Legacy task']));
  const page = await request(a,'GET','/tasks?q=Legacy%20task',200);
  expect(page.items).toEqual([expect.objectContaining({id,classification_status:'manual_required'})]);
  const detail = await request(a,'GET','/tasks/'+id,200);
  expect(detail.classification).toMatchObject({task_id:id,state:'manual_required'});
});

it('DC-039: one idempotency key creates one task, also for concurrent retries', async () => {
  const body = { title:'Buy milk offline', notes:'2 litres', duration_minutes:20, idempotency_key:'mobile-'+randomUUID() };
  const [first,second] = await Promise.all([request(a,'POST','/tasks',201,body), request(a,'POST','/tasks',201,body)]);
  expect(second).toEqual(first);
  expect(await request(a,'POST','/tasks',201,body)).toEqual(first);
  expect((await request(a,'GET','/tasks?q=milk%20offline',200)).items).toHaveLength(1);
  // The key is not stored on the task and does not leak into the answer.
  expect(first).not.toHaveProperty('idempotency_key');
});

it('DC-039: the key is refused for different fields, separate per owner, and not consumed by a rejected request', async () => {
  const key = 'web-' + randomUUID();
  await request(a,'POST','/tasks',404,{title:'Bad list',list_id:randomUUID(),idempotency_key:key});
  await request(a,'POST','/tasks',201,{title:'Key owner A',idempotency_key:key});
  const reused = await request(a,'POST','/tasks',409,{title:'Key owner A edited',idempotency_key:key});
  expect(reused.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  const other = await request(b,'POST','/tasks',201,{title:'Key owner B',idempotency_key:key});
  expect(other.owner_id).toBe(b);
  expect((await request(a,'GET','/tasks?q=Key%20owner',200)).items.map(item => item.title)).toEqual(['Key owner A']);
  await request(a,'POST','/tasks',422,{title:'Bad key',idempotency_key:'has spaces'});
});

it('DC-039: deleting a task removes its stored copy, and its key does not bring it back', async () => {
  const key = 'web-' + randomUUID();
  const body = { title:'Private title 4711', notes:'Private notes 4711', idempotency_key:key };
  const stored = async () => db.transaction(async client => JSON.stringify((await client.query('SELECT * FROM execution_records ORDER BY idempotency_key')).rows));
  const kept = await request(a,'POST','/tasks',201,{title:'Kept task 4712',idempotency_key:'web-'+randomUUID()});
  const task = await request(a,'POST','/tasks',201,body);
  expect(await stored()).toContain('Private notes 4711');
  await request(a,'DELETE','/tasks/'+task.id+'?expected_version='+task.version,204);
  const after = await stored();
  expect(after).not.toContain('4711');
  expect(after).toContain(kept.title);
  const again = await request(a,'POST','/tasks',409,body);
  expect(again.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  expect((await request(a,'GET','/tasks?q=4711',200)).items).toEqual([]);
});

it('DC-039: without a key two identical requests stay two tasks, as before', async () => {
  await request(a,'POST','/tasks',201,{title:'Twice on purpose'});
  await request(a,'POST','/tasks',201,{title:'Twice on purpose'});
  expect((await request(a,'GET','/tasks?q=Twice%20on%20purpose',200)).items).toHaveLength(2);
});
