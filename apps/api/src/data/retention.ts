import type { DatabaseDependency } from '../database.js';

/**
 * DC-046 retention and archive. Maintenance never scans or locks a whole table: every step reads the
 * expired prefix of an index, handles at most `batchSize` rows per short transaction, stops after
 * `maxBatches`, and skips rows another session holds (SKIP LOCKED). It can be stopped and resumed
 * at any time; rerunning repeats nothing because moved or deleted rows are gone.
 *
 * The windows below are PROPOSED defaults, not product rules: the owner decides the real retention
 * periods (see docs/runbooks/data-growth-and-migration.md). Callers always pass them explicitly.
 */
export type RetentionPolicy = Readonly<{
  /** Classification history older than this moves to classification_history_archive. */
  historyHotDays: number;
  /** Expired plan proposals / command drafts are deleted this long after they expired. */
  expiredGraceHours: number;
}>;

export const PROPOSED_RETENTION: RetentionPolicy = Object.freeze({ historyHotDays: 180, expiredGraceHours: 24 });

export type BatchLimits = Readonly<{ batchSize: number; maxBatches: number; jitterMs?: number }>;
export const DEFAULT_LIMITS: BatchLimits = Object.freeze({ batchSize: 1000, maxBatches: 50, jitterMs: 25 });

export type MaintenanceResult = { moved: number; deleted: number; batches: number; truncated: boolean };

function checkLimits(limits: BatchLimits) {
  if (!Number.isInteger(limits.batchSize) || limits.batchSize < 1 || limits.batchSize > 10_000) throw new RangeError('batchSize must be 1-10000.');
  if (!Number.isInteger(limits.maxBatches) || limits.maxBatches < 1 || limits.maxBatches > 100_000) throw new RangeError('maxBatches must be 1-100000.');
}

async function pause(limits: BatchLimits) {
  // Random jitter so several workers started together do not hit the same index range in lockstep.
  if (limits.jitterMs && limits.jitterMs > 0) await new Promise(resolve => setTimeout(resolve, Math.random() * limits.jitterMs!));
}

/** Runs one bounded batch statement repeatedly until it affects no rows or the batch budget is spent. */
async function drain(db: DatabaseDependency, limits: BatchLimits, statement: string, params: unknown[], kind: 'moved' | 'deleted'): Promise<MaintenanceResult> {
  checkLimits(limits);
  if (!db.transaction) throw new Error('Data service is unavailable.');
  const result: MaintenanceResult = { moved: 0, deleted: 0, batches: 0, truncated: false };
  for (; result.batches < limits.maxBatches;) {
    const affected = await db.transaction(async client => (await client.query(statement, [...params, limits.batchSize])).rowCount ?? 0);
    if (affected === 0) return result;
    result[kind] += affected;
    result.batches += 1;
    await pause(limits);
  }
  result.truncated = true; // budget spent: more work may remain for the next run
  return result;
}

/** Moves classification history recorded before `cutoff` to the archive, oldest first, preserving id/owner/task/snapshot. */
export function archiveClassificationHistory(db: DatabaseDependency, cutoff: Date, limits: BatchLimits = DEFAULT_LIMITS) {
  return drain(db, limits, `
    WITH batch AS (
      SELECT id FROM classification_history WHERE recorded_at < $1::timestamptz
      ORDER BY recorded_at, id LIMIT $2 FOR UPDATE SKIP LOCKED
    ), moved AS (
      DELETE FROM classification_history h USING batch WHERE h.id = batch.id
      RETURNING h.id, h.owner_id, h.task_id, h.snapshot, h.recorded_at
    )
    INSERT INTO classification_history_archive(id, owner_id, task_id, snapshot, recorded_at)
    SELECT id, owner_id, task_id, snapshot, recorded_at FROM moved`, [cutoff.toISOString()], 'moved');
}

/** Parameter order is (cutoff, batchSize) for every purge statement below. */
const PURGE = {
  planProposals: `
    DELETE FROM plan_proposals WHERE id IN (
      SELECT id FROM plan_proposals WHERE expires_at < $1::timestamptz ORDER BY expires_at, id LIMIT $2 FOR UPDATE SKIP LOCKED)`,
  commandDrafts: `
    DELETE FROM command_drafts WHERE id IN (
      SELECT id FROM command_drafts WHERE expires_at < $1::timestamptz ORDER BY expires_at, id LIMIT $2 FOR UPDATE SKIP LOCKED)`,
  // retain_until is the contract's minimum replay-protection window, so only rows past it are removed.
  executionRecords: `
    DELETE FROM execution_records e USING (
      SELECT owner_id, idempotency_key FROM execution_records WHERE retain_until < $1::timestamptz
      ORDER BY retain_until, owner_id, idempotency_key LIMIT $2 FOR UPDATE SKIP LOCKED) old
    WHERE e.owner_id = old.owner_id AND e.idempotency_key = old.idempotency_key`,
  // DC-048 / DC-065: fixed request and quota windows are only read while they are current, so a window that ended before
  // the grace cutoff is deleted. `window_start < $1` lets the window_start index bound the scan; the end check is exact.
  budgetRateWindows: windowPurge('budget_rate_owner'),
  usageQuotaOwnerWindows: windowPurge('usage_quota_owner'),
  usageQuotaGlobalWindows: windowPurge('usage_quota_global'),
  // DC-069: invitations of every state (pending, accepted, revoked) are removed once they are past expiry plus the grace period.
  organizationInvitations: `
    DELETE FROM organization_invitations WHERE id IN (
      SELECT id FROM organization_invitations WHERE expires_at < $1::timestamptz ORDER BY expires_at, id LIMIT $2 FOR UPDATE SKIP LOCKED)`,
} as const;

function windowPurge(table: 'budget_rate_owner' | 'usage_quota_owner' | 'usage_quota_global') {
  return `
    DELETE FROM ${table} WHERE ctid IN (
      SELECT ctid FROM ${table} WHERE window_start < $1::timestamptz AND window_start + make_interval(secs => window_seconds) < $1::timestamptz
      ORDER BY window_start LIMIT $2 FOR UPDATE SKIP LOCKED)`;
}

export type PurgeResult = Record<keyof typeof PURGE, MaintenanceResult>;

/** Deletes expired transient rows: proposals and drafts after expiry plus grace, execution records after retain_until, finished quota and request windows after their end plus grace. */
/** Deletes expired transient rows: proposals, drafts and organization invitations after expiry plus grace, execution records after retain_until. */
export async function purgeExpired(db: DatabaseDependency, now: Date, policy: RetentionPolicy = PROPOSED_RETENTION, limits: BatchLimits = DEFAULT_LIMITS): Promise<PurgeResult> {
  if (!Number.isFinite(policy.expiredGraceHours) || policy.expiredGraceHours < 0) throw new RangeError('expiredGraceHours must be >= 0.');
  const graceCutoff = new Date(now.getTime() - policy.expiredGraceHours * 3_600_000).toISOString();
  return {
    planProposals: await drain(db, limits, PURGE.planProposals, [graceCutoff], 'deleted'),
    commandDrafts: await drain(db, limits, PURGE.commandDrafts, [graceCutoff], 'deleted'),
    executionRecords: await drain(db, limits, PURGE.executionRecords, [now.toISOString()], 'deleted'),
    budgetRateWindows: await drain(db, limits, PURGE.budgetRateWindows, [graceCutoff], 'deleted'),
    usageQuotaOwnerWindows: await drain(db, limits, PURGE.usageQuotaOwnerWindows, [graceCutoff], 'deleted'),
    usageQuotaGlobalWindows: await drain(db, limits, PURGE.usageQuotaGlobalWindows, [graceCutoff], 'deleted'),
    organizationInvitations: await drain(db, limits, PURGE.organizationInvitations, [graceCutoff], 'deleted'),
  };
}

export function historyCutoff(now: Date, policy: RetentionPolicy = PROPOSED_RETENTION) {
  return new Date(now.getTime() - policy.historyHotDays * 86_400_000);
}
