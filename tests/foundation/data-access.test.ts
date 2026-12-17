import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigurationError } from '../../apps/api/src/config.js';
import { DEFAULT_POOL_CONFIG, readDatabasePoolConfig } from '../../apps/api/src/data/pool-config.js';
import {
  BUCKET_COUNT, InProcessOwnerRouter, OwnerDirectory, OwnerMovingError, bucketOf,
  type Executor, type ShardTarget,
} from '../../apps/api/src/data/owner-routing.js';
import { OWNER_TABLES } from '../../apps/api/src/data/owner-migration.js';
import { archiveClassificationHistory, historyCutoff, purgeExpired } from '../../apps/api/src/data/retention.js';

describe('DC-046 connection pool bounds', () => {
  it('keeps the previous defaults when nothing is configured', () => {
    expect(readDatabasePoolConfig({})).toEqual(DEFAULT_POOL_CONFIG);
    expect(DEFAULT_POOL_CONFIG.max).toBe(5);
  });
  it('accepts explicit values inside the bounds', () => {
    expect(readDatabasePoolConfig({ DB_POOL_MAX: '20', DB_STATEMENT_TIMEOUT_MS: '8000' })).toMatchObject({ max: 20, statementTimeoutMs: 8000 });
  });
  it.each([
    ['DB_POOL_MAX', '0'], ['DB_POOL_MAX', '51'], ['DB_POOL_MAX', '2.5'], ['DB_POOL_MAX', '-1'], ['DB_POOL_MAX', 'many'],
    ['DB_POOL_CONNECTION_TIMEOUT_MS', '99'], ['DB_STATEMENT_TIMEOUT_MS', '0'], ['DB_IDLE_IN_TRANSACTION_TIMEOUT_MS', '999999'],
  ])('rejects %s=%s naming only the variable', (name, value) => {
    expect(() => readDatabasePoolConfig({ [name]: value })).toThrow(ConfigurationError);
    try { readDatabasePoolConfig({ [name]: value }); } catch (error) {
      expect(String(error)).toContain(name);
      expect(String(error)).not.toContain(value === 'many' ? 'many' : `=${value}`);
    }
  });
});

const owner = randomUUID();
const fakeExecutor = (label: string, log: string[]): Executor => ({
  async transaction(run) { log.push(label); return run({ query: async () => ({ rows: [{ position: '0/16B3748' }] }) } as never); },
});

describe('DC-046 owner directory', () => {
  it('spreads buckets evenly and is stable for an owner', () => {
    const directory = OwnerDirectory.evenly(['a', 'b', 'c', 'd']);
    const counts = new Map<string, number>();
    for (let i = 0; i < 20000; i++) {
      const shard = directory.shardOf(randomUUID());
      counts.set(shard, (counts.get(shard) ?? 0) + 1);
    }
    for (const count of counts.values()) expect(count).toBeGreaterThan(4000);
    expect(directory.shardOf(owner)).toBe(directory.shardOf(owner.toUpperCase()));
    expect(bucketOf(owner)).toBeLessThan(BUCKET_COUNT);
  });
  it('isolates a pinned hot owner without moving any other owner', () => {
    const directory = OwnerDirectory.evenly(['a', 'b']);
    const others = Array.from({ length: 200 }, () => randomUUID());
    const before = others.map(id => directory.shardOf(id));
    directory.pin(owner, 'hot');
    expect(directory.shardOf(owner)).toBe('hot');
    expect(others.map(id => directory.shardOf(id))).toEqual(before);
  });
  it('round-trips through a JSON snapshot', () => {
    const directory = OwnerDirectory.evenly(['a', 'b']);
    directory.pin(owner, 'hot');
    const restored = new OwnerDirectory(JSON.parse(JSON.stringify(directory.snapshot())));
    expect(restored.shardOf(owner)).toBe('hot');
    expect(restored.epoch).toBe(directory.epoch);
  });
});

describe('DC-046 read-after-write routing', () => {
  const setup = (replicaCaughtUp: () => boolean) => {
    const log: string[] = [];
    const directory = OwnerDirectory.evenly(['s1']);
    const target: ShardTarget = {
      primary: fakeExecutor('primary', log), replica: fakeExecutor('replica', log),
      replicaHasReplayed: async () => replicaCaughtUp(),
    };
    return { log, directory, router: new InProcessOwnerRouter(directory, new Map([['s1', target]])) };
  };

  it('reads from the primary by default, even when a replica exists', async () => {
    const { router, log } = setup(() => true);
    expect((await router.read(owner, async () => 1)).servedBy).toBe('primary');
    expect(log).toEqual(['primary']);
  });
  it('never serves a read-your-writes read from a replica that has not replayed the write', async () => {
    let caughtUp = false;
    const { router } = setup(() => caughtUp);
    const { token } = await router.write(owner, async () => 'written');
    expect((await router.read(owner, async () => 1, { after: token })).servedBy).toBe('primary');
    caughtUp = true;
    expect((await router.read(owner, async () => 1, { after: token })).servedBy).toBe('replica');
  });
  it('serves a replica only for an explicit staleOk read', async () => {
    const { router } = setup(() => false);
    expect((await router.read(owner, async () => 1, { staleOk: true })).servedBy).toBe('replica');
  });
  it('ignores a token from an older routing epoch after the owner moves', async () => {
    const { router, directory } = setup(() => true);
    const { token } = await router.write(owner, async () => 1);
    directory.pin(owner, 's1'); // epoch changes
    expect((await router.read(owner, async () => 1, { after: token })).servedBy).toBe('primary');
  });
  it('pauses writes but not reads while an owner is frozen', async () => {
    const { router, directory } = setup(() => true);
    directory.freeze(owner);
    await expect(router.write(owner, async () => 1)).rejects.toThrow(OwnerMovingError);
    expect((await router.read(owner, async () => 1)).servedBy).toBe('primary');
    directory.thaw(owner);
    await expect(router.write(owner, async () => 1)).resolves.toBeDefined();
  });
});

describe('DC-046 maintenance bounds and move coverage', () => {
  it('rejects unbounded or invalid batch limits before touching the database', async () => {
    const db = { transaction: async () => { throw new Error('must not run'); }, ping: async () => {}, close: async () => {} };
    await expect(archiveClassificationHistory(db as never, new Date(), { batchSize: 0, maxBatches: 1 })).rejects.toThrow(RangeError);
    await expect(archiveClassificationHistory(db as never, new Date(), { batchSize: 10, maxBatches: 0 })).rejects.toThrow(RangeError);
    await expect(purgeExpired(db as never, new Date(), { historyHotDays: 1, expiredGraceHours: -1 })).rejects.toThrow(RangeError);
  });
  it('computes the history cutoff from the hot window', () => {
    const now = new Date('2026-12-17T00:00:00.000Z');
    expect(historyCutoff(now, { historyHotDays: 10, expiredGraceHours: 1 }).toISOString()).toBe('2026-12-07T00:00:00.000Z');
  });
  it('lists every owner table once, with the profile first (foreign-key order)', () => {
    const names = OWNER_TABLES.map(spec => spec.table);
    expect(new Set(names).size).toBe(names.length);
    expect(names[0]).toBe('user_profiles');
    expect(names.indexOf('tasks')).toBeGreaterThan(names.indexOf('task_lists'));
    expect(names.indexOf('classifications')).toBeGreaterThan(names.indexOf('tasks'));
  });
});
