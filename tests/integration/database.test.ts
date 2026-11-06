import pg from 'pg';
import { expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { PostgresDatabase } from '../../apps/api/src/database.js';

const { Pool } = pg;

function databaseUrl() {
  const value = process.env.DATABASE_URL?.trim();
  if (!value) throw new Error('DATABASE_URL is required for integration tests.');
  return value;
}

it('has applied the baseline migration and idempotent synthetic seed', async () => {
  const pool = new Pool({ connectionString: databaseUrl(), connectionTimeoutMillis: 5000 });
  try {
    const migrations = await pool.query(
      'SELECT version FROM schema_migrations WHERE version = $1',
      ['001_dc001_baseline.sql'],
    );
    expect(migrations.rows).toEqual([{ version: '001_dc001_baseline.sql' }]);

    const seed = await pool.query(
      'SELECT value FROM app_metadata WHERE key = $1',
      ['dc001-baseline'],
    );
    expect(seed.rows).toEqual([{ value: { scope: 'dc001', synthetic: true } }]);
  } finally {
    await pool.end();
  }
});

it('reports ready over real HTTP when PostgreSQL is reachable', async () => {
  const app = createApp({ database: new PostgresDatabase(databaseUrl()) });
  try {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(`${address}/health/ready`, {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(3000),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ready' });
  } finally {
    await app.close();
  }
});
