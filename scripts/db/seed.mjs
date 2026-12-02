import { createDatabaseClient, reportDatabaseFailure } from './shared.mjs';

let client;

try {
  client = createDatabaseClient();
  await client.connect();
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO app_metadata (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    ['dc001-baseline', JSON.stringify({ scope: 'dc001', synthetic: true })],
  );
  await client.query('COMMIT');
  process.stdout.write('Synthetic development seed completed.\n');
} catch (error) {
  await client?.query('ROLLBACK').catch(() => undefined);
  reportDatabaseFailure('Database seed', error);
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => undefined);
}
