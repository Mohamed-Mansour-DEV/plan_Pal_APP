import pg from 'pg';
import { ownsResource, type OwnedResource } from './modules/identity/ownership.js';
import type { Identity } from './modules/identity/auth.js';
import { DEFAULT_POOL_CONFIG, type DatabasePoolConfig } from './data/pool-config.js';

const { Pool } = pg;

export function reportBackgroundDatabaseError(error: unknown) {
  // pg emits `error` for idle clients when their connection fails in the
  // background. EventEmitter terminates the process when that event has no
  // listener, so keep this listener installed and never expose connection
  // details that may contain credentials.
  void error;
  process.stderr.write('Database connection failed in the background. Readiness will be checked again.\n');
}

export type DatabaseDependency = Readonly<{
  transaction?<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T>;
  ping(): Promise<void>;
  poolStats?(): { total: number; idle: number; waiting: number };
  close(): Promise<void>;
  ownsResource?(identity: Identity, kind: OwnedResource, id: string): Promise<boolean>;
  /** DC-040: true once this owner's deletion is confirmed but not yet finished. */
  deletionPending?(ownerId: string): Promise<boolean>;
}>;

export class PostgresDatabase implements DatabaseDependency {
  readonly #pool: pg.Pool;

  constructor(connectionString: string, pool: DatabasePoolConfig = DEFAULT_POOL_CONFIG) {
    this.#pool = new Pool({
      connectionString,
      connectionTimeoutMillis: pool.connectionTimeoutMs,
      idleTimeoutMillis: pool.idleTimeoutMs,
      max: pool.max,
      // DC-046: a slow or abandoned statement/transaction cannot hold a pooled connection forever.
      statement_timeout: pool.statementTimeoutMs,
      idle_in_transaction_session_timeout: pool.idleInTransactionTimeoutMs,
      application_name: 'planpal-api',
    });
    this.#pool.on('error', reportBackgroundDatabaseError);
  }

  async transaction<T>(run: (client: pg.PoolClient) => Promise<T>) {
    const client = await this.#pool.connect();
    let discard = false;
    // A checked-out client has no pool listener: if the server ends its session (idle-in-transaction or
    // administrator timeout) an unhandled 'error' event would crash the process. The failing query
    // rejects on its own; this only keeps the event from being fatal and marks the client for discard.
    const onClientError = () => { discard = true; reportBackgroundDatabaseError(undefined); };
    client.on('error', onClientError);
    try {
      await client.query('BEGIN');
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); }
      catch { discard = true; }
      throw error;
    } finally {
      client.off('error', onClientError);
      client.release(discard);
    }
  }

  /** Pool saturation snapshot for observability (DC-047): connections open, idle and callers waiting. */
  poolState() {
    return { total: this.#pool.totalCount, idle: this.#pool.idleCount, waiting: this.#pool.waitingCount };
  }

  async ping() {
    await this.#pool.query('SELECT 1');
  }

  poolStats() {
    return { total: this.#pool.totalCount, idle: this.#pool.idleCount, waiting: this.#pool.waitingCount };
  }

  async ownsResource(identity: Identity, kind: OwnedResource, id: string) {
    return ownsResource(this.#pool, identity, kind, id);
  }

  async deletionPending(ownerId: string) {
    const { rows } = await this.#pool.query(
      "SELECT 1 FROM account_deletion_receipts WHERE owner_id=$1 AND state='processing' LIMIT 1", [ownerId]);
    return rows.length > 0;
  }

  async close() {
    await this.#pool.end();
  }
}

export const unavailableDatabase: DatabaseDependency = Object.freeze({
  async ping() {
    throw new Error('Database dependency was not configured.');
  },
  async close() {},
});
