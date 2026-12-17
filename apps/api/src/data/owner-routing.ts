import { createHash } from 'node:crypto';
import type pg from 'pg';

/**
 * DC-046 owner routing. Every owner-scoped row lives on exactly one shard (a PostgreSQL primary,
 * optionally with read replicas). This module is the only place that decides which one, so adding
 * a shard or isolating a hot owner is a directory change plus a data move
 * (owner-migration.ts), not an application rewrite. It is a library inside the API process, not a
 * new service, and with one shard it is a pass-through.
 *
 * Read-after-write consistency (also documented in docs/architecture/dc046-data-access.md):
 *  1. All writes go to the owner's primary.
 *  2. Reads go to the primary unless the caller marks the read staleOk, or passes the token from its own last write AND the
 *     shard has a replica that proves it has replayed past that token. Otherwise the primary is used.
 *     A replica is therefore never read "hopefully"; the router cannot serve a stale read after a
 *     write the same caller already saw acknowledged.
 *  3. A token is only valid for the routing epoch it was issued in. After an owner moves, old tokens
 *     are ignored and reads use the new primary.
 *  4. While an owner is frozen for a move, new writes fail with OwnerMovingError; reads continue. A write
 *     that was already open when the freeze started is counted (beginWrite/endWrite); the move waits for it
 *     to finish (waitForWrites) before it takes its snapshot, so an acknowledged write can never be missed.
 */

export type ShardId = string;
export type OwnerClient = pg.PoolClient;

/** Opaque proof of a committed write: the shard, the routing epoch and the primary's WAL position. */
export type ConsistencyToken = Readonly<{ shard: ShardId; epoch: number; position: string }>;

export type Executor = Readonly<{ transaction<T>(run: (client: OwnerClient) => Promise<T>): Promise<T> }>;

export type ShardTarget = Readonly<{
  primary: Executor;
  replica?: Executor;
  /** True only when the replica has replayed at least `position` (pg: pg_last_wal_replay_lsn() >= position). */
  replicaHasReplayed?: (position: string) => Promise<boolean>;
  /** Primary WAL position after a commit (pg: pg_current_wal_lsn()). Defaults to that query. */
  currentPosition?: (client: OwnerClient) => Promise<string>;
}>;

export class OwnerMovingError extends Error {
  constructor() { super('Owner data is being moved; writes are paused.'); this.name = 'OwnerMovingError'; }
}
export class UnknownShardError extends Error {
  constructor() { super('Shard is not registered.'); this.name = 'UnknownShardError'; }
}

export type DirectorySnapshot = Readonly<{ epoch: number; buckets: readonly ShardId[]; pinned: Readonly<Record<string, ShardId>> }>;

export const BUCKET_COUNT = 4096;

/** Stable bucket for an owner id: first 12 bits of SHA-256. Never changes for an owner, so a move changes only the table. */
export function bucketOf(ownerId: string): number {
  const digest = createHash('sha256').update(ownerId.toLowerCase()).digest();
  return ((digest[0]! << 8) | digest[1]!) % BUCKET_COUNT;
}

/**
 * Owner -> shard directory. Fixed buckets give an even spread and let a whole bucket move at once;
 * `pinned` overrides isolate a hot owner on its own shard. The snapshot is JSON so a durable control
 * store can hold it later; it is deliberately not a database table yet (see the runbook).
 */
export class OwnerDirectory {
  #epoch: number;
  readonly #buckets: ShardId[];
  readonly #pinned = new Map<string, ShardId>();
  readonly #frozen = new Set<string>();
  readonly #openWrites = new Map<string, number>();
  readonly #idleWaiters = new Map<string, Array<() => void>>();

  constructor(snapshot: DirectorySnapshot) {
    if (snapshot.buckets.length !== BUCKET_COUNT) throw new RangeError(`Directory needs ${BUCKET_COUNT} buckets.`);
    this.#epoch = snapshot.epoch;
    this.#buckets = [...snapshot.buckets];
    for (const [owner, shard] of Object.entries(snapshot.pinned)) this.#pinned.set(owner.toLowerCase(), shard);
  }

  /** Spread buckets evenly over the given shards (round-robin). */
  static evenly(shards: readonly ShardId[]): OwnerDirectory {
    if (shards.length === 0) throw new RangeError('At least one shard is required.');
    return new OwnerDirectory({ epoch: 1, buckets: Array.from({ length: BUCKET_COUNT }, (_, i) => shards[i % shards.length]!), pinned: {} });
  }

  get epoch() { return this.#epoch; }

  shardOf(ownerId: string): ShardId {
    const key = ownerId.toLowerCase();
    return this.#pinned.get(key) ?? this.#buckets[bucketOf(key)]!;
  }

  /** Routes the owner to `shard` from now on (hot-owner isolation, or the flip step of a move). Bumps the epoch. */
  pin(ownerId: string, shard: ShardId) { this.#pinned.set(ownerId.toLowerCase(), shard); this.#epoch += 1; }
  unpin(ownerId: string) { this.#pinned.delete(ownerId.toLowerCase()); this.#epoch += 1; }
  isFrozen(ownerId: string) { return this.#frozen.has(ownerId.toLowerCase()); }
  freeze(ownerId: string) { this.#frozen.add(ownerId.toLowerCase()); }
  thaw(ownerId: string) { this.#frozen.delete(ownerId.toLowerCase()); }

  /** Marks a write as open for the owner. Call synchronously after the frozen check, and pair with endWrite. */
  beginWrite(ownerId: string) {
    const key = ownerId.toLowerCase();
    this.#openWrites.set(key, (this.#openWrites.get(key) ?? 0) + 1);
  }
  endWrite(ownerId: string) {
    const key = ownerId.toLowerCase();
    const left = (this.#openWrites.get(key) ?? 1) - 1;
    if (left > 0) { this.#openWrites.set(key, left); return; }
    this.#openWrites.delete(key);
    for (const wake of this.#idleWaiters.get(key) ?? []) wake();
    this.#idleWaiters.delete(key);
  }
  openWrites(ownerId: string) { return this.#openWrites.get(ownerId.toLowerCase()) ?? 0; }

  /** Resolves true when no write is open for the owner, false if `timeoutMs` passes first. */
  waitForWrites(ownerId: string, timeoutMs: number): Promise<boolean> {
    const key = ownerId.toLowerCase();
    if (!this.#openWrites.has(key)) return Promise.resolve(true);
    return new Promise<boolean>(resolve => {
      const timer = setTimeout(() => {
        const waiters = (this.#idleWaiters.get(key) ?? []).filter(wake => wake !== onIdle);
        if (waiters.length) this.#idleWaiters.set(key, waiters); else this.#idleWaiters.delete(key);
        resolve(false);
      }, timeoutMs);
      const onIdle = () => { clearTimeout(timer); resolve(true); };
      this.#idleWaiters.set(key, [...(this.#idleWaiters.get(key) ?? []), onIdle]);
    });
  }

  snapshot(): DirectorySnapshot {
    return { epoch: this.#epoch, buckets: [...this.#buckets], pinned: Object.fromEntries(this.#pinned) };
  }
}

export interface OwnerRouter {
  shardOf(ownerId: string): ShardId;
  /** Runs `run` in one transaction on the owner's primary and returns a token proving the commit. */
  write<T>(ownerId: string, run: (client: OwnerClient) => Promise<T>): Promise<{ value: T; token: ConsistencyToken }>;
  /** Runs `run` in one transaction. Uses a replica only when `after` is satisfied there; otherwise the primary. */
  read<T>(ownerId: string, run: (client: OwnerClient) => Promise<T>, options?: { after?: ConsistencyToken; staleOk?: boolean }): Promise<{ value: T; servedBy: 'primary' | 'replica' }>;
}

const WAL_POSITION = 'SELECT pg_current_wal_lsn()::text AS position';

/** In-process router over registered shards. No network hop, no extra service. */
export class InProcessOwnerRouter implements OwnerRouter {
  constructor(readonly directory: OwnerDirectory, private readonly shards: ReadonlyMap<ShardId, ShardTarget>) {}

  shardOf(ownerId: string) { return this.directory.shardOf(ownerId); }

  #target(ownerId: string) {
    const shard = this.directory.shardOf(ownerId);
    const target = this.shards.get(shard);
    if (!target) throw new UnknownShardError();
    return { shard, target };
  }

  async write<T>(ownerId: string, run: (client: OwnerClient) => Promise<T>) {
    if (this.directory.isFrozen(ownerId)) throw new OwnerMovingError();
    const { shard, target } = this.#target(ownerId);
    const epoch = this.directory.epoch;
    // Counted as open from here (no await since the frozen check) until the token is issued, so a move that
    // freezes the owner meanwhile waits for this write instead of snapshotting without it.
    this.directory.beginWrite(ownerId);
    try {
      const value = await target.primary.transaction(run);
      // The position is read after the commit, so it is >= the commit position: waiting for it is safe, never too early.
      const position = await target.primary.transaction(async client =>
        target.currentPosition ? target.currentPosition(client) : String((await client.query(WAL_POSITION)).rows[0].position));
      return { value, token: { shard, epoch, position } };
    } finally {
      this.directory.endWrite(ownerId);
    }
  }

  async read<T>(ownerId: string, run: (client: OwnerClient) => Promise<T>, options: { after?: ConsistencyToken; staleOk?: boolean } = {}) {
    const { shard, target } = this.#target(ownerId);
    const after = options.after;
    const usable = after !== undefined && after.shard === shard && after.epoch === this.directory.epoch;
    if (target.replica && target.replicaHasReplayed) {
      // Replica only for an explicit staleOk read, or when it has replayed the caller's own write token.
      if ((after === undefined && options.staleOk === true) || (after !== undefined && usable && await target.replicaHasReplayed(after.position))) {
        return { value: await target.replica.transaction(run), servedBy: 'replica' as const };
      }
    }
    return { value: await target.primary.transaction(run), servedBy: 'primary' as const };
  }
}

/**
 * Replica probe for PostgreSQL streaming replicas: true only when the replica has replayed at least
 * `position`. A server that is not in recovery (a primary) is always reported as "not replayed", so a
 * misconfigured replica entry can only cause a fallback to the primary, never a stale read.
 */
export function lsnReplayedProbe(replica: Executor): (position: string) => Promise<boolean> {
  return position => replica.transaction(async client => {
    const { rows } = await client.query('SELECT COALESCE(pg_is_in_recovery() AND pg_last_wal_replay_lsn() >= $1::pg_lsn, false) AS ok', [position]);
    return rows[0].ok === true;
  });
}
