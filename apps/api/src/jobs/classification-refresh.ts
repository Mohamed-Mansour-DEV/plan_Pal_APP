/**
 * DC-011 daily maintenance: re-evaluate classifications that are due
 * (stale, behind the profile context, or past their refresh time).
 *
 *   npm run jobs:classification:refresh
 *
 * Provider-free and safe to run at any time or more than once: each task is
 * refreshed in its own transaction with the normal lock order, and a refresh
 * that changes nothing writes nothing to history. Scheduling the command
 * (cron, platform scheduler) is a deployment concern (DC-030/DC-044).
 */
import { ConfigurationError } from '../config.js';
import { PostgresDatabase } from '../database.js';
import { refreshDueClassifications } from '../modules/domain/classification-lifecycle.js';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new ConfigurationError(['DATABASE_URL']);
  const limit = Number(process.env.CLASSIFICATION_REFRESH_LIMIT ?? 500);
  if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) throw new ConfigurationError(['CLASSIFICATION_REFRESH_LIMIT']);
  const db = new PostgresDatabase(url);
  try {
    const counts = await refreshDueClassifications(db, new Date(), limit);
    process.stdout.write(`Classification refresh: ${JSON.stringify(counts)}\n`);
  } finally {
    await db.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(error instanceof ConfigurationError ? `${error.message}\n` : 'Classification refresh failed.\n');
  process.exitCode = 1;
});
