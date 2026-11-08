import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createDatabaseClient, reportDatabaseFailure } from './shared.mjs';

const migrationsDirectory = resolve(process.cwd(), 'db/migrations');
let client;

try {
  client = createDatabaseClient();
  const files = (await readdir(migrationsDirectory))
    .filter(file => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
    .sort((left, right) => left.localeCompare(right));
  if (files.length === 0) throw new Error('No versioned migrations were found.');

  await client.connect();
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtext('planpal_schema_migrations'))");
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  for (const file of files) {
    const sql = await readFile(resolve(migrationsDirectory, file), 'utf8');
    const portableSql = sql.replaceAll('\r\n', '\n');
    const checksum = createHash('sha256').update(portableSql).digest('hex');
    const existing = await client.query(
      'SELECT checksum FROM schema_migrations WHERE version = $1',
      [file],
    );

    if (existing.rowCount === 1) {
      if (existing.rows[0].checksum !== checksum) throw new Error(`Checksum mismatch for ${file}.`);
      process.stdout.write(`Already applied ${file}.\n`);
      continue;
    }

    await client.query(sql);
    await client.query(
      'INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)',
      [file, checksum],
    );
    process.stdout.write(`Applied ${file}.\n`);
  }

  await client.query('COMMIT');
  process.stdout.write('Database migrations completed.\n');
} catch (error) {
  await client?.query('ROLLBACK').catch(() => undefined);
  reportDatabaseFailure('Database migration', error);
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => undefined);
}
