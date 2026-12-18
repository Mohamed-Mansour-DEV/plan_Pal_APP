import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { ReferralLedger } from '../../apps/api/src/modules/referral/ledger.ts';
import { createScratchDatabase, dropScratchDatabase, migrate } from '../../scripts/db/dc046-lib.mjs';

export const DAY = 86_400_000;
export const T0 = new Date('2026-12-01T00:00:00Z');
export const days = (n, from = T0) => new Date(from.getTime() + n * DAY);
export const ref = tag => `store-sub-${tag}-${randomUUID().slice(0, 8)}`;

/** One scratch database, migrated with every repository migration, and two independent pools (two API replicas). */
export async function createEnv() {
  const scratch = await createScratchDatabase('planpal_dc046');
  migrate(scratch.url);
  const replicas = [new PostgresDatabase(scratch.url.href), new PostgresDatabase(scratch.url.href)];
  const admin = new pg.Pool({ connectionString: scratch.url.href, max: 2 });
  const ledgers = replicas.map(database => new ReferralLedger(database));
  return {
    ledgers, admin, url: scratch.url, database: replicas[0],
    sql: async (text, params) => (await admin.query(text, params)).rows,
    /** A referrer with a code. */
    async referrer() { const owner = randomUUID(); return { owner, code: await ledgers[0].codeFor(owner) }; },
    /** attribute -> first paid -> returns the friend and the subscription reference. */
    async paidFriend(code, paidAt = T0) {
      const friend = randomUUID(); const sub = ref('f');
      await ledgers[0].attribute(friend, code, paidAt);
      await ledgers[0].recordFirstPaid(friend, sub, paidAt, paidAt);
      return { friend, sub };
    },
    async drop() {
      await Promise.all(replicas.map(database => database.close()));
      await admin.end();
      await dropScratchDatabase(scratch.name);
    },
  };
}
