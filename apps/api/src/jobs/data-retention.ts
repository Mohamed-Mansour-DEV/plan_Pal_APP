/**
 * DC-046 data retention maintenance: archives old classification history and purges expired
 * transient rows in bounded batches (see apps/api/src/data/retention.ts).
 *
 *   npm run jobs:retention
 *
 * Safe to run at any time or more than once; each run is bounded by DATA_RETENTION_BATCH_SIZE and
 * DATA_RETENTION_MAX_BATCHES and reports whether work remains. The retention windows are proposed
 * defaults until the owner decides them: set DATA_RETENTION_HISTORY_HOT_DAYS and
 * DATA_RETENTION_EXPIRED_GRACE_HOURS to override. Scheduling is a deployment concern (DC-030/DC-044).
 */
import { ConfigurationError } from '../config.js';
import { PostgresDatabase } from '../database.js';
import { archiveClassificationHistory, historyCutoff, purgeExpired, PROPOSED_RETENTION } from '../data/retention.js';

function integer(name: string, fallback: number, min: number, max: number) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) throw new ConfigurationError([name]);
  return value;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new ConfigurationError(['DATABASE_URL']);
  const policy = {
    historyHotDays: integer('DATA_RETENTION_HISTORY_HOT_DAYS', PROPOSED_RETENTION.historyHotDays, 1, 3650),
    expiredGraceHours: integer('DATA_RETENTION_EXPIRED_GRACE_HOURS', PROPOSED_RETENTION.expiredGraceHours, 0, 720),
  };
  const limits = {
    batchSize: integer('DATA_RETENTION_BATCH_SIZE', 1000, 1, 10_000),
    maxBatches: integer('DATA_RETENTION_MAX_BATCHES', 50, 1, 100_000),
    jitterMs: 25,
  };
  const db = new PostgresDatabase(url);
  try {
    const now = new Date();
    const history = await archiveClassificationHistory(db, historyCutoff(now, policy), limits);
    const purged = await purgeExpired(db, now, policy, limits);
    process.stdout.write(`Data retention: ${JSON.stringify({ history, purged })}\n`);
  } finally {
    await db.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(error instanceof ConfigurationError ? `${error.message}\n` : 'Data retention failed.\n');
  process.exitCode = 1;
});
