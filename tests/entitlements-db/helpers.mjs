import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { EntitlementService } from '../../apps/api/src/modules/entitlements/service.ts';
import { signTestNotification, signTestProof, TestStoreAdapter } from '../../apps/api/src/modules/entitlements/test-adapter.ts';
import { createScratchDatabase, dropScratchDatabase, migrate } from '../../scripts/db/dc046-lib.mjs';

export const SECRET = 'test-only-signing-secret-for-dc056'; // a test double's key; protects nothing
export const sessionId = randomUUID();
export const identity = { async verify(ownerId) { return { ownerId, sessionId }; } };
export const consentGranted = { async allowsAiSharing() { return true; } };
/** An app closes its database when it closes; tests share the pools, so the app gets a view that cannot be closed. */
export const shared = (database) => ({ transaction: (run) => database.transaction(run), ping: () => database.ping(), poolStats: () => database.poolStats?.(), ownsResource: (...args) => database.ownsResource(...args), deletionPending: (...args) => database.deletionPending(...args), async close() {} });

export const PRODUCTS = new Map([
  ['apple:planpal.pro.monthly', 'pro'], ['apple:planpal.pro-plus.monthly', 'pro_plus'],
  ['google:planpal.pro.monthly', 'pro'], ['google:planpal.pro-plus.monthly', 'pro_plus'],
]);

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const iso = (ms) => new Date(ms).toISOString();

/**
 * One scratch database, migrated with every repository migration, and TWO independent pools on it, each with its
 * own service. Each pair stands in for one API replica: they share nothing except PostgreSQL and the store double.
 */
export async function createEnv() {
  const scratch = await createScratchDatabase('planpal_dc046');
  migrate(scratch.url);
  const replicas = [new PostgresDatabase(scratch.url.href), new PostgresDatabase(scratch.url.href)];
  const admin = new pg.Pool({ connectionString: scratch.url.href, max: 2 });
  const adapters = { apple: new TestStoreAdapter('apple', SECRET), google: new TestStoreAdapter('google', SECRET) };
  const services = replicas.map((database) => new EntitlementService(database, { adapters: Object.values(adapters), products: PRODUCTS }));
  return {
    replicas, services, adapters, url: scratch.url, admin,
    sql: async (text, params) => (await admin.query(text, params)).rows,
    async reset() {
      await admin.query('DELETE FROM store_events; DELETE FROM store_subscriptions; DELETE FROM store_account_bindings;');
      adapters.apple.store.clear(); adapters.google.store.clear();
      adapters.apple.down = false; adapters.google.down = false;
    },
    async drop() {
      await Promise.all(replicas.map((database) => database.close()));
      await admin.end();
      await dropScratchDatabase(scratch.name);
    },
  };
}

/** A proof for `owner`'s binding token. Pass `binding: null` or another token to model a purchase for no one or someone else. */
export function proof(binding, overrides = {}) {
  const now = Date.now();
  return signTestProof(SECRET, {
    ref: 'orig-1', product: 'planpal.pro.monthly', state: 'active', autoRenew: true, periodEnd: iso(now + 30 * DAY), graceEnd: null,
    observedAt: iso(now), binding, ...overrides,
  });
}

let counter = 0;
/** A signed notification. `time` is epoch ms. */
export function notification(type, time, overrides = {}) {
  return signTestNotification(SECRET, { id: `evt-${++counter}-${randomUUID().slice(0, 8)}`, type, time: iso(time), ref: 'orig-1', ...overrides });
}
