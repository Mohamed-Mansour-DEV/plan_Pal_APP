/** DC-047: values sampled on a timer: queue lag, dead letters and database connections. */
import type { DatabaseDependency } from '../database.js';
import { logError, logEvent, type Metric } from './log.js';

export async function sampleQueue(database: DatabaseDependency) {
  if (!database.transaction) return;
  const row = await database.transaction(async (client) => (await client.query<{ queued: number; running: number; oldest: number; dead: number }>(`
    SELECT count(*) FILTER (WHERE state='queued')::int AS queued, count(*) FILTER (WHERE state='running')::int AS running,
      COALESCE(EXTRACT(epoch FROM now() - min(available_at) FILTER (WHERE state='queued' AND available_at <= now())), 0)::float8 AS oldest,
      (SELECT count(*)::int FROM jobs WHERE state='failed' AND updated_at > now() - interval '5 minutes') AS dead
    FROM jobs WHERE state IN ('queued','running')`)).rows[0]!);
  logEvent('queue', {}, [
    { name: 'QueueDepth', value: row.queued, unit: 'Count' },
    { name: 'QueueRunning', value: row.running, unit: 'Count' },
    { name: 'QueueOldestSeconds', value: Math.round(row.oldest), unit: 'Seconds' },
    { name: 'DeadLetterJobs', value: row.dead, unit: 'Count' },
  ]);
}

export function samplePool(database: DatabaseDependency, extra: readonly Metric[] = []) {
  const pool = database.poolStats?.();
  logEvent('pool', {}, [...(pool ? [
    { name: 'DbPoolTotal', value: pool.total, unit: 'Count' } as const,
    { name: 'DbPoolIdle', value: pool.idle, unit: 'Count' } as const,
    { name: 'DbPoolWaiting', value: pool.waiting, unit: 'Count' } as const,
  ] : []), ...extra]);
}

/** Runs `sample` now and on every interval. A failed sample is logged, never fatal. */
export function every(sample: () => unknown, intervalMs = Number(process.env.OBSERVABILITY_INTERVAL_MS) || 60_000) {
  const run = async () => {
    try { await sample(); }
    catch (error) { logError('sample_failed', error); }
  };
  void run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
