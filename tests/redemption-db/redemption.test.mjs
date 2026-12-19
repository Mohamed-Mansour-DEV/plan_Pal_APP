import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCTS, T0, createEnv, days } from './helpers.mjs';

// DC-060: redeeming a referral reward through a store offer. Real PostgreSQL, two API-replica pools, a test signer and a fake
// store. No real Apple or Google call exists; every confirmation below is what DC-056's verified store-event path would pass in.
let env;
beforeAll(async () => { env = await createEnv(); });
afterAll(async () => { await env?.drop(); });
const a = () => env.redeem[0];
const refused = async promise => promise.then(() => null, error => error);
const NOW = days(15);
const reserve = (owner, extra = {}, at = NOW) => a().reserve(owner, env.request(extra), at);

describe('the campaign is blocked unless every tier is verified', () => {
  it('has no offers at all: blocked, and nothing is reserved', async () => {
    const r = await env.creditedReferrer(1);
    expect(await a().campaignStatus('google', 'US')).toBe('blocked');
    const error = await refused(reserve(r.owner));
    expect(error?.message).toBe('Referral rewards are not available in this store yet.');
    expect(await env.rows(r.owner)).toHaveLength(0);
  });

  it('is still blocked with 21 of 22 offers: a missing tier is never skipped silently', async () => {
    await env.sql('DELETE FROM referral_offer_mappings');
    await env.seedOffers({ skip: row => row.productKey === 'pro_plus_monthly' && row.percent === 30 });
    expect(await a().campaignStatus('google', 'US')).toBe('blocked');
    const r = await env.creditedReferrer(1);
    expect((await refused(reserve(r.owner)))?.message).toBe('Referral rewards are not available in this store yet.');
  });

  it('opens per platform and territory only when all 22 are present', async () => {
    await env.sql('DELETE FROM referral_offer_mappings');
    await env.seedOffers({ platform: 'google', territory: 'US' });
    expect(await a().campaignStatus('google', 'US')).toBe('open');
    expect(await a().campaignStatus('google', 'GB')).toBe('blocked');
    expect(await a().campaignStatus('apple', 'US')).toBe('blocked');
    const r = await env.creditedReferrer(1);
    expect((await refused(reserve(r.owner, { territory: 'GB' })))?.message).toBe('Referral rewards are not available in this store yet.');
    expect((await refused(reserve(r.owner, { platform: 'apple' })))?.message).toBe('Referral rewards are not available in this store yet.');
  });

  it('refuses a mapping that is not a verified, supported offer', async () => {
    const insert = (overrides = {}) => env.sql(`INSERT INTO referral_offer_mappings(platform, product_key, target_percent, territory, mechanism, store_product_id, offer_ref, regular_price_minor, offer_price_minor, currency, duration_iso, eligible_states, sandbox_verified_at, sandbox_evidence)
      VALUES ($1,'pro_monthly',10,'DE',$2,'p','o',1499,1349,'EUR',$3,'{active}',$4,'sandbox-run-0002')`,
      [overrides.platform ?? 'google', overrides.mechanism ?? 'google_play_offer', overrides.duration ?? 'P1M', overrides.verified === null ? null : new Date()]);
    await expect(insert({ verified: null })).rejects.toThrow(/sandbox_verified_at/);
    await expect(insert({ platform: 'apple', mechanism: 'google_play_offer' })).rejects.toThrow();
    await expect(insert({ platform: 'apple', mechanism: 'apple_offer_code' })).rejects.toThrow();
    await expect(insert({ duration: 'P1Y' })).rejects.toThrow();
    await expect(env.sql(`INSERT INTO referral_offer_mappings(platform, product_key, target_percent, territory, mechanism, store_product_id, offer_ref, regular_price_minor, offer_price_minor, currency, duration_iso, eligible_states, sandbox_verified_at, sandbox_evidence)
      VALUES ('google','pro_monthly',10,'DE','google_play_offer','p','o',1499,1499,'EUR','P1M','{active}',now(),'sandbox-run-0002')`)).rejects.toThrow();
  });
});

describe('eligibility', () => {
  it('needs a credited friend', async () => {
    const r = await env.referrer();
    expect((await refused(reserve(r.owner)))?.message).toBe('There is no referral reward to redeem.');
    expect((await refused(reserve(randomUUID())))?.message).toBe('There is no referral reward to redeem.');
  });

  it('is not given for a pending friend, and not after the friend refunded', async () => {
    const r = await env.referrer();
    const { friend, sub } = await env.paidFriend(r.code, T0);
    expect((await refused(reserve(r.owner, {}, days(5))))?.message).toBe('There is no referral reward to redeem.'); // still pending
    await env.ledgers[0].vestDue(days(14));
    await env.ledgers[0].recordRefund(sub, days(16));
    expect((await refused(reserve(r.owner, {}, days(17))))?.message).toBe('There is no referral reward to redeem.');
    expect(friend).toBeTruthy();
  });

  it('is for the monthly plans only: annual plans and unknown products are refused', async () => {
    const r = await env.creditedReferrer(1);
    for (const productKey of ['pro_annual', 'pro_plus_annual', 'enterprise']) {
      expect((await refused(reserve(r.owner, { productKey })))?.message).toBe('Referral rewards apply to the monthly Pro and Pro Plus plans only.');
    }
  });

  it('needs a subscriber state the verified offer allows, and fails closed when it is unknown', async () => {
    const r = await env.creditedReferrer(1);
    expect((await refused(reserve(r.owner, { subscriberState: 'grace_or_billing_retry' })))?.message).toBe('This reward cannot be applied to the current subscription state.');
    expect((await refused(reserve(r.owner, { subscriberState: null })))?.message).toBe('This reward cannot be applied to the current subscription state.');
    expect(await env.rows(r.owner)).toHaveLength(0);
    expect((await reserve(r.owner, { subscriberState: 'expired' })).outcome).toBe('reserved');
  });
});

describe('exact price and duration', () => {
  it('shows the stored store terms for the earned tier, one billing period', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner, { productKey: 'pro_plus_monthly' });
    expect(offer.outcome).toBe('reserved');
    expect(offer.redemption.terms).toEqual({ earnedPercent: 10, effectivePercent: 10, regularPriceMinor: 2999, offerPriceMinor: 2699, currency: 'USD', duration: 'P1M' });
    expect(offer.redemption).toMatchObject({ state: 'reserved', offerRef: 'ref-pro_plus_monthly-10', storeProductId: 'planpal.pro_plus_monthly' });
  });

  it('uses the tier the person earned (12% for two friends) and the product asked for', async () => {
    const r = await env.creditedReferrer(2);
    const offer = await reserve(r.owner);
    expect(offer.redemption.terms).toMatchObject({ earnedPercent: 12, regularPriceMinor: 1499, offerPriceMinor: 1319 });
  });

  it('reports the effective discount when the store price point differs from the target tier', async () => {
    await env.sql(`UPDATE referral_offer_mappings SET offer_price_minor = 1299 WHERE platform='google' AND territory='US' AND product_key='pro_monthly' AND target_percent=12`);
    const r = await env.creditedReferrer(2);
    const offer = await reserve(r.owner);
    expect(offer.redemption.terms).toMatchObject({ earnedPercent: 12, effectivePercent: 13, offerPriceMinor: 1299 });
    await env.sql(`UPDATE referral_offer_mappings SET offer_price_minor = 1319 WHERE platform='google' AND territory='US' AND product_key='pro_monthly' AND target_percent=12`);
  });

  it('keeps the terms that were shown even if the store offer changes afterwards', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    await env.sql(`UPDATE referral_offer_mappings SET offer_price_minor = 1319, offer_ref = 'changed' WHERE platform='google' AND territory='US' AND product_key='pro_monthly' AND target_percent=10`);
    const stored = await a().get(r.owner, offer.redemption.id);
    expect(stored.terms.offerPriceMinor).toBe(1349);
    expect(stored.offerRef).toBe('ref-pro_monthly-10');
    await env.sql(`UPDATE referral_offer_mappings SET offer_price_minor = 1349, offer_ref = 'ref-pro_monthly-10' WHERE platform='google' AND territory='US' AND product_key='pro_monthly' AND target_percent=10`);
  });
});

describe('a reward is redeemed once, from any device', () => {
  it('returns the same reservation for the same request id', async () => {
    const r = await env.creditedReferrer(1);
    const request = env.request();
    const first = await a().reserve(r.owner, request, NOW);
    const again = await env.redeem[1].reserve(r.owner, request, NOW);
    expect(first.outcome).toBe('reserved');
    expect(again.outcome).toBe('replayed');
    expect(again.redemption.id).toBe(first.redemption.id);
    expect(await env.rows(r.owner)).toHaveLength(1);
  });

  it('refuses a request id that was used for a different request', async () => {
    const r = await env.creditedReferrer(1);
    const request = env.request();
    await a().reserve(r.owner, request, NOW);
    expect((await refused(a().reserve(r.owner, { ...request, productKey: 'pro_plus_monthly' }, NOW)))?.message).toBe('This request id was already used for a different request.');
  });

  it('gives a second device the reservation that exists instead of a second one', async () => {
    const r = await env.creditedReferrer(1);
    const phone = await a().reserve(r.owner, env.request(), NOW);
    const tablet = await env.redeem[1].reserve(r.owner, env.request(), NOW);
    expect(tablet.outcome).toBe('in_progress');
    expect(tablet.redemption.id).toBe(phone.redemption.id);
    expect(await env.rows(r.owner)).toHaveLength(1);
  });

  it('lets exactly one of many parallel requests from two replicas reserve', async () => {
    const r = await env.creditedReferrer(1);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => env.redeem[i % 2].reserve(r.owner, env.request(), NOW)));
    expect(results.filter(x => x.outcome === 'reserved')).toHaveLength(1);
    expect(results.filter(x => x.outcome === 'in_progress')).toHaveLength(11);
    expect(new Set(results.map(x => x.redemption.id)).size).toBe(1);
    expect(await env.rows(r.owner)).toHaveLength(1);
  });

  it('lets a redeemed reward be redeemed again only after a new friend qualifies', async () => {
    const r = await env.creditedReferrer(1);
    const first = await reserve(r.owner);
    expect(await a().confirm(r.owner, first.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: first.redemption.offerRef }, NOW)).toBe('consumed');
    const again = await reserve(r.owner);
    expect(again.outcome).toBe('already_redeemed');
    expect(again.redemption.id).toBe(first.redemption.id);
    expect(again.authorization).toBeNull();
    await env.paidFriend(r.code, T0);
    await env.ledgers[0].vestDue(days(14));
    const next = await reserve(r.owner);
    expect(next.outcome).toBe('reserved');
    expect(next.redemption.terms.earnedPercent).toBe(12);
    expect(next.redemption.id).not.toBe(first.redemption.id);
  });

  it('does not hand out a second reward when a refund and a new friend net out', async () => {
    const r = await env.referrer();
    const one = await env.paidFriend(r.code, T0);
    await env.ledgers[0].vestDue(days(14));
    const first = await reserve(r.owner);
    await a().confirm(r.owner, first.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: first.redemption.offerRef }, NOW);
    await env.ledgers[0].recordRefund(one.sub, days(16)); // credit reversed
    expect((await refused(reserve(r.owner, {}, days(17))))?.message).toBe('There is no referral reward to redeem.');
  });
});

describe('confirmation from the verified store event', () => {
  it('consumes once; the same event again and a different event for the same reward change nothing', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    const event = `evt-${randomUUID()}`;
    const input = { storeEventId: event, offerRef: offer.redemption.offerRef, subscriptionRef: `store-sub-${randomUUID()}` };
    expect(await a().confirm(r.owner, offer.redemption.id, input, NOW)).toBe('consumed');
    expect(await env.redeem[1].confirm(r.owner, offer.redemption.id, input, NOW)).toBe('duplicate');
    expect(await a().confirm(r.owner, offer.redemption.id, { ...input, storeEventId: `evt-${randomUUID()}` }, NOW)).toBe('already_consumed');
    expect(await env.rows(r.owner)).toMatchObject([{ state: 'consumed' }]);
    expect((await env.events(r.owner)).map(e => e.event)).toEqual(['reserved', 'confirmed', 'duplicate_store_redemption']);
  });

  it('settles the same confirmation once under parallel delivery from two replicas', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    const input = { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef };
    const out = await Promise.all(Array.from({ length: 8 }, (_, i) => env.redeem[i % 2].confirm(r.owner, offer.redemption.id, input, NOW)));
    expect(out.filter(x => x === 'consumed')).toHaveLength(1);
    expect(out.filter(x => x === 'duplicate')).toHaveLength(7);
  });

  it('does not consume for another offer, another account or an unknown reservation', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    expect(await a().confirm(r.owner, offer.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: 'some-other-offer' }, NOW)).toBe('offer_mismatch');
    expect(await a().confirm(randomUUID(), offer.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef }, NOW)).toBe('not_found');
    expect(await a().confirm(r.owner, randomUUID(), { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef }, NOW)).toBe('not_found');
    expect((await a().get(r.owner, offer.redemption.id)).state).toBe('reserved');
  });

  it('flags, but never claws back, a redemption confirmed after the referrer lost the credit', async () => {
    const r = await env.referrer();
    const one = await env.paidFriend(r.code, T0);
    await env.ledgers[0].vestDue(days(14));
    const offer = await reserve(r.owner);
    await env.ledgers[0].recordRefund(one.sub, days(16));
    expect(await a().confirm(r.owner, offer.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef }, days(17))).toBe('consumed');
    expect((await a().get(r.owner, offer.redemption.id))).toMatchObject({ state: 'consumed', standingDropped: true });
  });
});

describe('failure releases the reward only after reconciliation', () => {
  const observed = (redeemed, at, proof = `proof-${randomUUID()}`) => ({ redeemed, observedAt: at, proofId: proof });

  it('a failed purchase keeps the reward held, even for a new request from another device', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    expect(await a().fail(r.owner, offer.redemption.id, 'user_cancelled', NOW)).toBe('failed');
    expect(await a().fail(r.owner, offer.redemption.id, 'user_cancelled', NOW)).toBe('duplicate');
    const retry = await reserve(r.owner);
    expect(retry.outcome).toBe('in_progress');
    expect(retry.redemption.state).toBe('failed');
    expect(retry.authorization).toBeNull(); // a failed reservation is never signed again
  });

  it('does not release before the signed offer has expired, even if the store sees nothing yet', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    await a().fail(r.owner, offer.redemption.id, 'store_error', NOW);
    const early = new Date(NOW.getTime() + 600_000);
    expect(await a().reconcile(r.owner, offer.redemption.id, observed(false, early), early)).toBe('too_early');
    expect((await a().get(r.owner, offer.redemption.id)).state).toBe('failed');
  });

  it('releases after expiry when the store confirms nothing was redeemed, and then the reward can be reserved again', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    await a().fail(r.owner, offer.redemption.id, 'store_declined', NOW);
    const late = new Date(offer.redemption.expiresAt.getTime() + 1000);
    const proof = `proof-${randomUUID()}`;
    expect(await a().reconcile(r.owner, offer.redemption.id, observed(false, late, proof), late)).toBe('released');
    expect(await env.redeem[1].reconcile(r.owner, offer.redemption.id, observed(false, late, proof), late)).toBe('duplicate');
    const again = await reserve(r.owner, {}, late);
    expect(again.outcome).toBe('reserved');
    expect(again.redemption.id).not.toBe(offer.redemption.id);
  });

  it('treats an expired but untouched reservation as failed, and still waits for the store', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    const late = new Date(offer.redemption.expiresAt.getTime() + 1000);
    expect(await a().reconcile(r.owner, offer.redemption.id, observed(false, new Date(NOW.getTime() + 60_000)), new Date(NOW.getTime() + 60_000))).toBe('not_failed');
    expect(await a().expireDue(late)).toBeGreaterThanOrEqual(1);
    expect((await a().get(r.owner, offer.redemption.id))).toMatchObject({ state: 'failed' });
    expect(await a().reconcile(r.owner, offer.redemption.id, observed(false, late), late)).toBe('released');
  });

  it('consumes instead of releasing when the store says the offer was redeemed after all', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    await a().fail(r.owner, offer.redemption.id, 'store_error', NOW);
    const late = new Date(offer.redemption.expiresAt.getTime() + 1000);
    expect(await a().reconcile(r.owner, offer.redemption.id, { redeemed: true, observedAt: late, proofId: `proof-${randomUUID()}`, subscriptionRef: `store-sub-${randomUUID()}` }, late)).toBe('consumed');
    expect((await reserve(r.owner, {}, late)).outcome).toBe('already_redeemed');
  });

  it('does not count a late confirmation twice when the released reward was handed out again and redeemed', async () => {
    const r = await env.creditedReferrer(1);
    const first = await reserve(r.owner);
    await a().fail(r.owner, first.redemption.id, 'store_error', NOW);
    const late = new Date(first.redemption.expiresAt.getTime() + 1000);
    await a().reconcile(r.owner, first.redemption.id, observed(false, late), late);
    const second = await reserve(r.owner, {}, late);
    expect(await a().confirm(r.owner, second.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: second.redemption.offerRef }, late)).toBe('consumed');
    expect(await a().confirm(r.owner, first.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: first.redemption.offerRef }, late)).toBe('late_redemption_conflict');
    expect((await a().get(r.owner, first.redemption.id)).state).toBe('released');
    expect((await env.rows(r.owner)).filter(x => x.state === 'consumed')).toHaveLength(1);
  });

  it('records a late confirmation as consumed when nothing else holds the reward', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    await a().fail(r.owner, offer.redemption.id, 'store_error', NOW);
    const late = new Date(offer.redemption.expiresAt.getTime() + 1000);
    await a().reconcile(r.owner, offer.redemption.id, observed(false, late), late);
    expect(await a().confirm(r.owner, offer.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef }, late)).toBe('consumed');
  });

  it('the reconciliation job asks the store, applies each answer, and leaves unanswered ones alone', async () => {
    const owners = [];
    for (let i = 0; i < 4; i++) { const r = await env.creditedReferrer(1); owners.push({ r, offer: await reserve(r.owner) }); }
    const late = new Date(owners[0].offer.redemption.expiresAt.getTime() + 5000);
    const answers = [{ redeemed: false }, { redeemed: true }, null, 'throw'];
    const lookup = { observe: async redemption => {
      const i = owners.findIndex(x => x.offer.redemption.id === redemption.id);
      if (i < 0) return null; // reservations of other tests
      const answer = answers[i];
      if (answer === 'throw') throw new Error('store down');
      return answer ? { ...answer, observedAt: late, proofId: `proof-${randomUUID()}`, subscriptionRef: `store-sub-${randomUUID()}` } : null;
    } };
    const counts = await a().reconcileDue(lookup, { at: late, limit: 500 });
    expect(counts.released).toBeGreaterThanOrEqual(1);
    expect(counts.consumed).toBeGreaterThanOrEqual(1);
    const states = await Promise.all(owners.map(x => a().get(x.r.owner, x.offer.redemption.id)));
    expect(states.map(s => s.state)).toEqual(['released', 'consumed', 'failed', 'failed']);
  });
});

describe('offer signing', () => {
  it('signs a new reservation once with only the offer, the reservation id and the account binding', async () => {
    env.signer.calls.length = 0;
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    expect(offer.authorization).toMatchObject({ keyId: 'TESTKEY001' });
    expect(env.signer.verify(env.signer.calls[0], offer.authorization)).toBe(true);
    expect(Object.keys(env.signer.calls[0]).sort()).toEqual(['accountBinding', 'expiresAt', 'issuedAt', 'mechanism', 'nonce', 'offerRef', 'platform', 'storeProductId']);
    expect(env.signer.calls[0].nonce).toBe(offer.redemption.id);
  });

  it('never signs a confirmed, failed or expired reservation', async () => {
    const r = await env.creditedReferrer(1);
    const request = env.request();
    const offer = await a().reserve(r.owner, request, NOW);
    const calls = env.signer.calls.length;
    const afterExpiry = new Date(offer.redemption.expiresAt.getTime() + 1000);
    expect((await a().reserve(r.owner, request, afterExpiry)).authorization).toBeNull();
    await a().confirm(r.owner, offer.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef }, NOW);
    expect((await a().reserve(r.owner, request, NOW)).authorization).toBeNull();
    expect(env.signer.calls.length).toBe(calls);
  });

  it('answers 503 for an Apple promotional offer that cannot be signed, and the reservation stays open for a retry', async () => {
    await env.seedOffers({ platform: 'apple', territory: 'US' });
    env.signer.nullFor.add('apple_promotional_offer');
    const r = await env.creditedReferrer(1);
    const request = env.request({ platform: 'apple' });
    const error = await refused(a().reserve(r.owner, request, NOW));
    expect(error).toMatchObject({ status: 503 });
    env.signer.nullFor.clear();
    const retry = await a().reserve(r.owner, request, NOW);
    expect(retry.outcome).toBe('replayed');
    expect(retry.authorization).not.toBeNull();
  });
});

describe('expiry, input limits and erasure', () => {
  it('rejects an unreasonable reservation lifetime and a short request id', async () => {
    const r = await env.creditedReferrer(1);
    expect((await refused(a().reserve(r.owner, env.request({ ttlSeconds: 5 }), NOW)))?.status).toBe(422);
    expect((await refused(a().reserve(r.owner, env.request({ ttlSeconds: 90_000 }), NOW)))?.status).toBe(422);
    await expect(env.sql("SELECT * FROM referral_redeem_reserve($1,'short','google','pro_monthly','US','active')", [r.owner])).rejects.toThrow(/idempotency key/);
  });

  it('keeps no raw store event id, proof id or subscription reference, and no price or person data in the log', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    const eventId = `evt-${randomUUID()}`; const subscriptionRef = `store-sub-${randomUUID()}`; const proof = `proof-${randomUUID()}`;
    await a().confirm(r.owner, offer.redemption.id, { storeEventId: eventId, offerRef: offer.redemption.offerRef, subscriptionRef }, NOW);
    await a().reconcile(r.owner, offer.redemption.id, { redeemed: true, observedAt: NOW, proofId: proof }, NOW);
    const dump = JSON.stringify([await env.events(r.owner), await env.sql('SELECT subscription_digest FROM referral_redemptions WHERE owner_id=$1', [r.owner])]);
    for (const secret of [eventId, subscriptionRef, proof, r.owner]) expect(dump).not.toContain(secret);
    expect(dump).toMatch(/[0-9a-f]{64}/);
  });

  it('erasing the referrer removes every reservation and event, and a late confirmation finds nothing', async () => {
    const r = await env.creditedReferrer(1);
    const offer = await reserve(r.owner);
    await env.sql('DELETE FROM user_profiles WHERE owner_id=$1', [r.owner]);
    expect(await env.rows(r.owner)).toHaveLength(0);
    expect(await env.events(r.owner)).toHaveLength(0);
    expect(await a().confirm(r.owner, offer.redemption.id, { storeEventId: `evt-${randomUUID()}`, offerRef: offer.redemption.offerRef }, NOW)).toBe('not_found');
  });

  it('one product at a time: the reward reserved for Pro cannot also be reserved for Pro Plus', async () => {
    const r = await env.creditedReferrer(1);
    const pro = await reserve(r.owner, { productKey: 'pro_monthly' });
    const plus = await reserve(r.owner, { productKey: 'pro_plus_monthly' });
    expect(plus.outcome).toBe('in_progress');
    expect(plus.redemption.id).toBe(pro.redemption.id);
    expect(Object.keys(PRODUCTS)).toContain(plus.redemption.productKey);
  });
});
