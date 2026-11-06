import pg from 'pg';

const { Pool } = pg;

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
