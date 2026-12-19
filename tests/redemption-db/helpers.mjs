import { createHmac, randomUUID } from 'node:crypto';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { ReferralRedemption } from '../../apps/api/src/modules/referral/redemption.ts';
import { createEnv as createReferralEnv, days, T0 } from '../referral-db/helpers.mjs';

export { days, T0 };
export const TIERS = [10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];
export const PRODUCTS = { pro_monthly: 1499, pro_plus_monthly: 2999 };
export const key = () => `req-${randomUUID()}`;

/** A signer that signs with a TEST secret generated per run. It stands in for the owner's store key, which is never in the repository. */
export class TestSigner {
  constructor() { this.secret = randomUUID(); this.calls = []; this.nullFor = new Set(); }
  async sign(input) {
    this.calls.push(input);
    if (this.nullFor.has(input.mechanism)) return null;
    const payload = [input.platform, input.storeProductId, input.offerRef, input.nonce, input.accountBinding, input.issuedAt.toISOString()].join('\u2063');
    return { keyId: 'TESTKEY001', signature: createHmac('sha256', this.secret).update(payload).digest('base64'), issuedAt: input.issuedAt };
  }
  verify(input, authorization) {
    const payload = [input.platform, input.storeProductId, input.offerRef, input.nonce, input.accountBinding, authorization.issuedAt.toISOString()].join('\u2063');
    return createHmac('sha256', this.secret).update(payload).digest('base64') === authorization.signature;
  }
}

/** The DC-059 environment plus two redemption services over two pools (two API replicas) sharing one signer. */
export async function createEnv() {
  const base = await createReferralEnv();
  const replicas = [new PostgresDatabase(base.url.href), new PostgresDatabase(base.url.href)];
  const signer = new TestSigner();
  const redeem = replicas.map(database => new ReferralRedemption(database, signer));
  const env = {
    ...base, signer, redeem,
    /** Inserts a verified offer for every tier of both monthly plans (22 cells). `change(row)` may adjust one row; `skip(row)` drops it. */
    async seedOffers({ platform = 'google', territory = 'US', skip = () => false, change = row => row } = {}) {
      for (const [productKey, regular] of Object.entries(PRODUCTS)) for (const percent of TIERS) {
        const row = change({ platform, productKey, percent, territory, regular, offer: Math.round(regular * (100 - percent) / 100), states: ['new_or_free', 'active', 'expired'] });
        if (skip(row)) continue;
        await base.sql(`INSERT INTO referral_offer_mappings(platform, product_key, target_percent, territory, mechanism, store_product_id, offer_ref, regular_price_minor, offer_price_minor, currency, duration_iso, eligible_states, sandbox_verified_at, sandbox_evidence)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'USD','P1M',$10,now(),'sandbox-run-0001')`,
          [row.platform, row.productKey, row.percent, row.territory, row.platform === 'apple' ? 'apple_promotional_offer' : 'google_play_offer', `planpal.${row.productKey}`, `ref-${row.productKey}-${row.percent}`, row.regular, row.offer, row.states]);
      }
    },
    /** A referrer who has `friends` vested, credited friends. */
    async creditedReferrer(friends = 1) {
      const r = await base.referrer();
      for (let i = 0; i < friends; i++) await base.paidFriend(r.code, T0);
      await base.ledgers[0].vestDue(days(14));
      return r;
    },
    request(extra = {}) { return { idempotencyKey: key(), platform: 'google', productKey: 'pro_monthly', territory: 'US', subscriberState: 'active', accountBinding: 'binding-test-1', ...extra }; },
    async rows(owner) { return base.sql('SELECT * FROM referral_redemptions WHERE owner_id=$1 ORDER BY created_at', [owner]); },
    async events(owner) { return base.sql('SELECT event, event_digest, detail FROM referral_redemption_events WHERE owner_id=$1 ORDER BY id', [owner]); },
    async drop() { await Promise.all(replicas.map(database => database.close())); await new Promise(resolve => setTimeout(resolve, 100)); await base.drop(); },
  };
  return env;
}
