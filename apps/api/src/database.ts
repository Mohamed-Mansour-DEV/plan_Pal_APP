import pg from 'pg';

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
  ping(): Promise<void>;
  close(): Promise<void>;
}>;

export class PostgresDatabase implements DatabaseDependency {
  readonly #pool: pg.Pool;

  constructor(connectionString: string) {
    this.#pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 1000,
      max: 5,
      application_name: 'planpal-api',
    });
    this.#pool.on('error', reportBackgroundDatabaseError);
  }

  async ping() {
    await this.#pool.query('SELECT 1');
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
