import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { DEFAULT_POOL_CONFIG } from '../../apps/api/src/data/pool-config.ts';
import {
  InProcessOwnerRouter, OwnerDirectory, OwnerMovingError, lsnReplayedProbe,
} from '../../apps/api/src/data/owner-routing.ts';
import { EXCLUDED_TABLES, OWNER_TABLES, OwnerMoveError, moveOwner, purgeMovedOwner } from '../../apps/api/src/data/owner-migration.ts';
import { allTaskIds, appFor, createShard } from './helpers.mjs';

let a, b, dbA, dbB, appA, appB, directory, router;
const executor = db => ({ transaction: run => db.transaction(run) });

beforeAll(async () => {
  [a, b] = await Promise.all([createShard({ prefix: 'planpal-dc046-owner-' }), createShard({ prefix: 'planpal-dc046-shard-b-' })]);
  dbA = new PostgresDatabase(a.url.href); dbB = new PostgresDatabase(b.url.href);
  appA = appFor(dbA); appB = appFor(dbB);
  directory = OwnerDirectory.evenly(['a']);
  for (const owner of [...a.owners.whale, ...a.owners.hot, ...a.owners.mid, ...a.owners.small]) directory.pin(owner, 'a');
  for (const owner of [...b.owners.whale, ...b.owners.hot, ...b.owners.mid, ...b.owners.small]) directory.pin(owner, 'b');
  router = new InProcessOwnerRouter(directory, new Map([['a', { primary: executor(dbA) }], ['b', { primary: executor(dbB) }]]));
}, 180000);
afterAll(async () => {
  await Promise.all([appA?.close(), appB?.close()]);
  await Promise.all([a?.drop(), b?.drop()]);
});

const connect = async shard => { const client = new pg.Client({ connectionString: shard.url.href }); await client.connect(); return client; };
const countOwnerRows = async (pool, owner) => {
  const counts = {};
  for (const { table } of OWNER_TABLES) counts[table] = Number((await pool.query(`SELECT count(*) AS n FROM ${table} WHERE owner_id=$1`, [owner])).rows[0].n);
  return counts;
};

describe('owner move rehearsal (shard a -> shard b)', () => {
  it('knows every table that carries an owner_id, so a new owner-scoped table cannot be left behind', async () => {
    const { rows } = await a.pool.query(`
      SELECT DISTINCT c.table_name FROM information_schema.columns c JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public' AND c.column_name = 'owner_id'`);
    const known = new Set([...OWNER_TABLES.map(spec => spec.table), ...Object.keys(EXCLUDED_TABLES)]);
    expect(rows.map(row => row.table_name).filter(name => !known.has(name))).toEqual([]);
  });

  it('moves the hottest owner preserving counts, ids, ownership and content; other owners are untouched', async () => {
    const owner = a.owners.whale[0];
    const idsBefore = await allTaskIds(appA, owner);
    const countsBefore = await countOwnerRows(a.pool, owner);
    expect(countsBefore.tasks).toBeGreaterThan(500);
    expect(countsBefore.classification_history).toBeGreaterThan(100);
    const neighbour = a.owners.hot[0];
    const neighbourBefore = await countOwnerRows(a.pool, neighbour);
    const bOthersBefore = await countOwnerRows(b.pool, b.owners.hot[0]);

    const [source, target] = [await connect(a), await connect(b)];
    let report;
    try { report = await moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory }); } finally { await source.end(); await target.end(); }

    expect(report.tables.every(t => t.source === t.target && t.keysMatch && t.contentMatch)).toBe(true);
    expect(report.rows).toBe(Object.values(countsBefore).reduce((x, y) => x + y, 0));
    expect(report.foreignOwnersUntouched).toBe(true);
    expect(report.epochAfter).toBeGreaterThan(report.epochBefore);
    expect(directory.shardOf(owner)).toBe('b');

    // Counts per table identical on the target.
    expect(await countOwnerRows(b.pool, owner)).toEqual(countsBefore);
    // Ids preserved: the real paginated API on the new shard lists exactly the same task ids in the same order.
    expect(await allTaskIds(appB, owner)).toEqual(idsBefore);
    // Ownership: nothing on the target for this owner points at any other owner, and every task has its Inbox/list.
    const orphans = await b.pool.query(`SELECT count(*)::int AS n FROM tasks t LEFT JOIN task_lists l ON l.owner_id = t.owner_id AND l.id = t.list_id WHERE t.owner_id=$1 AND l.id IS NULL`, [owner]);
    expect(orphans.rows[0].n).toBe(0);
    expect((await b.pool.query('SELECT count(*)::int AS n FROM task_lists WHERE owner_id=$1 AND is_inbox', [owner])).rows[0].n).toBe(1);
    // Neither the neighbour on the source nor the owners already on the target changed.
    expect(await countOwnerRows(a.pool, neighbour)).toEqual(neighbourBefore);
    expect(await countOwnerRows(b.pool, b.owners.hot[0])).toEqual(bOthersBefore);
    // History ids are re-issued from the target sequence and stay unique there.
    const hist = (await b.pool.query('SELECT count(*)::int AS n, count(DISTINCT id)::int AS d FROM classification_history')).rows[0];
    expect(hist.n).toBe(hist.d);

    // The router now sends this owner to the new shard, and writes work there.
    expect(router.shardOf(owner)).toBe('b');
    const written = await router.write(owner, client => client.query("UPDATE user_profiles SET planning_gap_minutes = 15 WHERE owner_id=$1 RETURNING planning_gap_minutes", [owner]));
    expect(written.value.rows[0].planning_gap_minutes).toBe(15);
  });

  it('purges the source copy only after the flip, and only that owner', async () => {
    const owner = a.owners.whale[0];
    const neighbour = a.owners.hot[0];
    const neighbourBefore = await countOwnerRows(a.pool, neighbour);
    const stillRouted = new OwnerDirectory(directory.snapshot()); stillRouted.pin(owner, 'a');
    await expect(purgeMovedOwner(a.pool, owner, 'a', stillRouted)).rejects.toThrow(OwnerMoveError);
    expect(await purgeMovedOwner(a.pool, owner, 'a', directory)).toBe(1);
    expect(Object.values(await countOwnerRows(a.pool, owner)).every(n => n === 0)).toBe(true);
    expect(await countOwnerRows(a.pool, neighbour)).toEqual(neighbourBefore);
  });

  it('refuses to move or purge a person who belongs to an organization, so their organizations are not handed on or deleted', async () => {
    const owner = a.owners.mid[0];
    const admin = a.owners.mid[1];
    const countsBefore = await countOwnerRows(a.pool, owner);
    const org = (await a.pool.query("INSERT INTO organizations(name) VALUES ('Shard test') RETURNING id")).rows[0].id;
    await a.pool.query("INSERT INTO organization_members(org_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'admin')", [org, owner, admin]);
    const [source, target] = [await connect(a), await connect(b)];
    try {
      await expect(moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory })).rejects.toThrow(/belongs to an organization/);
    } finally { await source.end(); await target.end(); }
    expect(directory.shardOf(owner)).toBe('a');
    expect(directory.isFrozen(owner)).toBe(false);
    expect(Object.values(await countOwnerRows(b.pool, owner)).every(n => n === 0)).toBe(true);
    // A person who joined after being moved: the purge of the source copy is refused, inside its lock.
    const moved = new OwnerDirectory(directory.snapshot()); moved.pin(owner, 'b');
    await expect(purgeMovedOwner(a.pool, owner, 'a', moved)).rejects.toThrow(/belongs to an organization/);
    const client = await connect(a);
    try { await expect(purgeMovedOwner(client, owner, 'a', moved)).rejects.toThrow(/belongs to an organization/); } finally { await client.end(); }
    expect(await countOwnerRows(a.pool, owner)).toEqual(countsBefore);
    const roles = (await a.pool.query('SELECT user_id, role FROM organization_members WHERE org_id = $1 ORDER BY role DESC', [org])).rows;
    expect(roles).toEqual([{ user_id: owner, role: 'owner' }, { user_id: admin, role: 'admin' }]);
    await a.pool.query('DELETE FROM organizations WHERE id = $1', [org]);
  });

  it('leaves everything unchanged when the move fails before the flip', async () => {
    const owner = a.owners.hot[1];
    const countsBefore = await countOwnerRows(a.pool, owner);
    const [source, target] = [await connect(a), await connect(b)];
    try {
      await expect(moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory, beforeFlip: async () => { throw new Error('injected failure'); } })).rejects.toThrow('injected failure');
    } finally { await source.end(); await target.end(); }
    expect(directory.shardOf(owner)).toBe('a');
    expect(directory.isFrozen(owner)).toBe(false);
    expect(Object.values(await countOwnerRows(b.pool, owner)).every(n => n === 0)).toBe(true);
    expect(await countOwnerRows(a.pool, owner)).toEqual(countsBefore);
    await expect(router.write(owner, async () => 'still writable')).resolves.toBeDefined();
  });

  it('detects altered data: a trigger that rewrites titles on the target aborts the move and commits nothing', async () => {
    const owner = a.owners.mid[0];
    await b.pool.query(`CREATE FUNCTION dc046_corrupt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.title := 'changed'; RETURN NEW; END $$`);
    await b.pool.query('CREATE TRIGGER dc046_corrupt BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION dc046_corrupt()');
    const [source, target] = [await connect(a), await connect(b)];
    try {
      await expect(moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory })).rejects.toThrow(/Verification failed for tasks/);
    } finally { await source.end(); await target.end(); await b.pool.query('DROP TRIGGER dc046_corrupt ON tasks'); }
    expect(directory.shardOf(owner)).toBe('a');
    expect(Object.values(await countOwnerRows(b.pool, owner)).every(n => n === 0)).toBe(true);
  });

  it('refuses to move between shards whose schema versions differ', async () => {
    const owner = a.owners.mid[1];
    await b.pool.query("INSERT INTO schema_migrations(version, checksum) VALUES ('999_unreviewed.sql', 'x')");
    const [source, target] = [await connect(a), await connect(b)];
    try { await expect(moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory })).rejects.toThrow(/schemas differ/); }
    finally { await source.end(); await target.end(); await b.pool.query("DELETE FROM schema_migrations WHERE version = '999_unreviewed.sql'"); }
  });

  it('pauses writes to the owner while it moves but keeps serving reads', async () => {
    const owner = a.owners.mid[2];
    let writeBlocked = false, readServed = false;
    const [source, target] = [await connect(a), await connect(b)];
    try {
      await moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory, beforeFlip: async () => {
        await router.write(owner, async () => 1).catch(error => { writeBlocked = error instanceof OwnerMovingError; });
        readServed = (await router.read(owner, async client => (await client.query('SELECT 1 FROM user_profiles WHERE owner_id=$1', [owner])).rowCount)).value === 1;
      } });
    } finally { await source.end(); await target.end(); }
    expect(writeBlocked).toBe(true);
    expect(readServed).toBe(true);
  });

  it('waits for a write that is already open, so the committed change is on the target (no lost write)', async () => {
    const owner = a.owners.mid[3];
    const taskId = (await a.pool.query('SELECT id FROM tasks WHERE owner_id=$1 ORDER BY id LIMIT 1', [owner])).rows[0].id;
    let opened, release;
    const isOpen = new Promise(resolve => { opened = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    // 1. Open a write and change a title, do not commit yet.
    const write = router.write(owner, async client => {
      await client.query("UPDATE tasks SET title = 'changed during move' WHERE owner_id=$1 AND id=$2", [owner, taskId]);
      opened(); await gate;
    });
    await isOpen;
    const [source, target] = [await connect(a), await connect(b)];
    let moved = false;
    // 2. Start the move while the write is open: it must not snapshot yet.
    const move = moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory }).then(report => { moved = true; return report; });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(moved).toBe(false);
    expect(directory.isFrozen(owner)).toBe(true);
    // 3. Commit the write; the move may now proceed.
    release();
    const { token } = await write;
    const report = await move.finally(async () => { await source.end(); await target.end(); });
    expect(report.tables.every(t => t.source === t.target && t.contentMatch)).toBe(true);
    // 4. The acknowledged change is on the target; the token is from the old epoch, so reads use the new primary.
    const read = await router.read(owner, async client => (await client.query('SELECT title FROM tasks WHERE id=$1 AND owner_id=$2', [taskId, owner])).rows[0].title, { after: token });
    expect(read.value).toBe('changed during move');
    expect(directory.shardOf(owner)).toBe('b');
    expect(directory.openWrites(owner)).toBe(0);
  });

  it('fails clearly and thaws when an open write does not finish within the bound; nothing is copied', async () => {
    const owner = a.owners.mid[4];
    let opened, release;
    const isOpen = new Promise(resolve => { opened = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const write = router.write(owner, async () => { opened(); await gate; });
    await isOpen;
    const [source, target] = [await connect(a), await connect(b)];
    try {
      await expect(moveOwner(source, target, { ownerId: owner, from: 'a', to: 'b', directory, writeDrainTimeoutMs: 200 })).rejects.toThrow(/still open after 200 ms/);
    } finally { await source.end(); await target.end(); }
    expect(directory.isFrozen(owner)).toBe(false);
    expect(directory.shardOf(owner)).toBe('a');
    expect(Object.values(await countOwnerRows(b.pool, owner)).every(n => n === 0)).toBe(true);
    release(); await write;
    expect(directory.openWrites(owner)).toBe(0);
  });
});

describe('read-after-write through the routing interface (real PostgreSQL)', () => {
  it('a write is visible to the same caller\'s next read, from the owner\'s primary, with a WAL position token', async () => {
    const owner = b.owners.small[0];
    const { value: taskId, token } = await router.write(owner, async client => {
      const { rows } = await client.query("INSERT INTO tasks(owner_id, title) VALUES ($1, 'Read-after-write') RETURNING id", [owner]);
      return rows[0].id;
    });
    expect(token.position).toMatch(/^[0-9A-F]+\/[0-9A-F]+$/);
    const read = await router.read(owner, async client => (await client.query('SELECT title FROM tasks WHERE id=$1 AND owner_id=$2', [taskId, owner])).rows[0], { after: token });
    expect(read.servedBy).toBe('primary');
    expect(read.value).toEqual({ title: 'Read-after-write' });
  });

  it('a lagging replica is bypassed until it proves it replayed the write, then used', async () => {
    const owner = b.owners.small[1];
    let replayed = false;
    const stale = { transaction: async () => { throw new Error('stale replica must not be read'); } };
    const fresh = executor(dbB);
    let replica = stale;
    const lagRouter = new InProcessOwnerRouter(new OwnerDirectory(directory.snapshot()), new Map([['b', {
      primary: executor(dbB), get replica() { return replica; }, replicaHasReplayed: async () => replayed,
    }]]));
    const { token } = await lagRouter.write(owner, async client => (await client.query("UPDATE user_profiles SET planning_gap_minutes = 30 WHERE owner_id=$1 RETURNING 1", [owner])).rowCount);
    const read = await lagRouter.read(owner, async client => (await client.query('SELECT planning_gap_minutes FROM user_profiles WHERE owner_id=$1', [owner])).rows[0].planning_gap_minutes, { after: token });
    expect(read).toEqual({ value: 30, servedBy: 'primary' });
    replayed = true; replica = fresh;
    expect((await lagRouter.read(owner, async () => 1, { after: token })).servedBy).toBe('replica');
  });

  it('the PostgreSQL LSN probe reports "not replayed" on a primary, so a mis-registered replica falls back safely', async () => {
    const probe = lsnReplayedProbe(executor(dbB));
    expect(await probe('0/0')).toBe(false);
  });
});

describe('connection pool bounds (real PostgreSQL)', () => {
  it('a pool of 2 never opens a third connection and rejects the third caller within the connect timeout', async () => {
    const small = new PostgresDatabase(a.url.href, { ...DEFAULT_POOL_CONFIG, max: 2, connectionTimeoutMs: 300 });
    const release = []; const holders = [];
    for (let i = 0; i < 2; i++) holders.push(small.transaction(client => new Promise(resolve => { release.push(() => resolve(undefined)); void client; })));
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(small.poolState()).toMatchObject({ total: 2, idle: 0 });
    const started = performance.now();
    await expect(small.transaction(async () => 1)).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(1500);
    expect(small.poolState().total).toBe(2);
    release.forEach(fn => fn()); await Promise.all(holders); await small.close();
  });

  it('a statement over the timeout is cancelled by the server', async () => {
    const limited = new PostgresDatabase(a.url.href, { ...DEFAULT_POOL_CONFIG, statementTimeoutMs: 500 });
    await expect(limited.transaction(client => client.query('SELECT pg_sleep(3)'))).rejects.toMatchObject({ code: '57014' });
    await limited.close();
  });

  it('an abandoned open transaction is ended by the server instead of holding its connection forever', async () => {
    const limited = new PostgresDatabase(a.url.href, { ...DEFAULT_POOL_CONFIG, idleInTransactionTimeoutMs: 1000 });
    await expect(limited.transaction(async client => { await client.query('SELECT 1'); await new Promise(resolve => setTimeout(resolve, 2500)); await client.query('SELECT 1'); })).rejects.toThrow();
    await limited.close();
  });
});
