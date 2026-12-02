import pg from 'pg';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { PostgresDatabase } from '../../apps/api/src/database.js';

const { Pool } = pg;

afterEach(() => vi.restoreAllMocks());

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

it('survives an idle PostgreSQL disconnect and reconnects on the next check', async () => {
  const database = new PostgresDatabase(databaseUrl());
  const control = new Pool({
    connectionString: databaseUrl(),
    connectionTimeoutMillis: 5000,
    application_name: 'planpal-integration-control',
  });
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

  try {
    await database.ping();
    const terminated = await control.query<{ terminated: boolean }>(`
      SELECT pg_terminate_backend(pid) AS terminated
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND usename = current_user
        AND application_name = 'planpal-api'
        AND pid <> pg_backend_pid()
    `);
    expect(terminated.rows).toContainEqual({ terminated: true });

    const deadline = Date.now() + 3000;
    while (write.mock.calls.length === 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    expect(write).toHaveBeenCalledWith(
      'Database connection failed in the background. Readiness will be checked again.\n',
    );
    await expect(database.ping()).resolves.toBeUndefined();
  } finally {
    await database.close();
    await control.end();
  }
});
