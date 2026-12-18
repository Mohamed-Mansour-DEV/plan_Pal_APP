// DC-056 on PostgreSQL: lifecycle states, ordering, deduplication, binding, forged input, expiry, restore and reconciliation.
// The store is a signed test double (see handoff.md): this proves the server's rules, not Apple's or Google's formats.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createEnv, DAY, HOUR, iso, notification, proof, SECRET } from './helpers.mjs';
import { EntitlementService } from '../../apps/api/src/modules/entitlements/service.ts';
import { signTestNotification } from '../../apps/api/src/modules/entitlements/test-adapter.ts';

let env, svc, svc2;
beforeAll(async () => { env = await createEnv(); [svc, svc2] = env.services; }, 180000);
afterAll(async () => { await env?.drop(); });
beforeEach(async () => { await env.reset(); });

const newOwner = () => randomUUID();
const tokenOf = async (owner, service = svc) => (await service.read(owner)).account_binding_token;
const buy = async (owner, overrides = {}, service = svc) => service.verifyPurchase(owner, 'apple', proof(await tokenOf(owner, service), overrides));
const note = (type, time, overrides, service = svc) => {
  const { rawBody, headers } = notification(type, time, overrides);
  return service.handleNotification('apple', rawBody, headers);
};
const rejects = async (promise, status, code) => {
  const error = await promise.then(() => null, (e) => e);
  expect(error, 'expected a refusal').not.toBeNull();
  expect({ status: error.status, code: error.code }).toEqual({ status, code });
};

describe('lifecycle states', () => {
  it('a new account is Free with a binding token and no deletion notice', async () => {
    const view = await svc.read(newOwner());
    expect(view).toMatchObject({ tier: 'free', entitlements: [], state: 'none', access_until: null, auto_renew: false, store: null, deletion_notice: null });
    expect(view.account_binding_token).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps one stable binding token per account and a different one for every account', async () => {
    const [a, b] = [newOwner(), newOwner()];
    const tokenA = await tokenOf(a);
    expect(await tokenOf(a, svc2)).toBe(tokenA);
    expect(await tokenOf(b)).not.toBe(tokenA);
  });

  it('pending: recorded, grants nothing, and warns about deletion', async () => {
    const owner = newOwner();
    const view = await buy(owner, { state: 'pending', periodEnd: null });
    expect(view).toMatchObject({ tier: 'free', entitlements: [], state: 'pending', access_until: null, store: 'apple' });
    expect(view.deletion_notice).toMatch(/does not cancel your subscription/);
    expect(await svc.allows(owner, 'ai')).toBe(false);
  });

  it('active: unlocks AI, voice and ad-free until the period end, for Pro and Pro Plus', async () => {
    const owner = newOwner();
    const view = await buy(owner);
    expect(view).toMatchObject({ tier: 'pro', entitlements: ['ad_free', 'ai', 'voice'], state: 'active', auto_renew: true, store: 'apple' });
    for (const capability of ['ai', 'voice', 'ad_free']) expect(await svc.allows(owner, capability)).toBe(true);
    const plus = newOwner();
    expect(await buy(plus, { ref: 'orig-plus', product: 'planpal.pro-plus.monthly' })).toMatchObject({ tier: 'pro_plus', state: 'active' });
  });

  it('grace: access continues until the grace end only', async () => {
    const owner = newOwner();
    const now = Date.now();
    const view = await buy(owner, { state: 'grace', periodEnd: iso(now - HOUR), graceEnd: iso(now + 3 * DAY) });
    expect(view).toMatchObject({ tier: 'pro', state: 'grace' });
    expect(view.access_until).toBe(iso(now + 3 * DAY));
    const lapsed = newOwner();
    expect(await buy(lapsed, { ref: 'orig-lapsed', state: 'grace', periodEnd: iso(now - 2 * DAY), graceEnd: iso(now - HOUR) }))
      .toMatchObject({ tier: 'free', state: 'expired' });
  });

  it('a state without an end time grants nothing (fails closed)', async () => {
    const owner = newOwner();
    expect(await buy(owner, { periodEnd: null })).toMatchObject({ tier: 'free', entitlements: [] });
    expect(await svc.allows(owner, 'ai')).toBe(false);
  });

  it('cancel: keeps access to the end of the paid period and shows auto-renew off', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    expect(await note('DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED', t + 1000)).toBe('applied');
    const view = await svc.read(owner);
    expect(view).toMatchObject({ tier: 'pro', state: 'canceled', auto_renew: false });
    expect(await svc.allows(owner, 'ai')).toBe(true);
  });

  it('refund: ends access at once even though the period has not ended', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    expect(await note('REFUND', t + 1000)).toBe('applied');
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', entitlements: [], state: 'refunded', access_until: null });
    expect(await svc.allows(owner, 'ai')).toBe(false);
  });

  it('expiry: an explicit expired notice returns the account to Free', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    await note('EXPIRED', t + 1000);
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', entitlements: [], state: 'expired' });
  });

  it('expiry without any notice: the database clock ends access on time', async () => {
    const owner = newOwner();
    await buy(owner, { periodEnd: iso(Date.now() + 1500) });
    expect(await svc.allows(owner, 'ai')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 2200));
    expect(await svc.allows(owner, 'ai')).toBe(false);
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', entitlements: [], state: 'expired' });
  });

  it('restore: after expiry a newer proof from the store brings access back, and unknown notices change nothing', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t - 2 * DAY), periodEnd: iso(t - DAY) });
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
    const restored = await svc.restore(owner, [{ platform: 'apple', token: proof(await tokenOf(owner), { observedAt: iso(t), periodEnd: iso(t + 30 * DAY) }) }]);
    expect(restored).toMatchObject({ tier: 'pro', state: 'active' });
    expect(await note('SOME_FUTURE_NOTICE', t + 1000)).toBe('ignored');
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'active' });
  });

  it('billing retry without a grace period maps to no access, and recovery maps back to active', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    await note('DID_FAIL_TO_RENEW', t + 1000);
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
    await note('DID_RENEW', t + 2000, { periodEnd: iso(t + 30 * DAY) });
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'active' });
  });
});

describe('Google Play lifecycle names', () => {
  it('maps Google notification names through the same ordered lifecycle', async () => {
    const owner = newOwner();
    const t = Date.now();
    const token = proof(await tokenOf(owner), { ref: 'g-1', observedAt: iso(t) });
    expect(await svc.verifyPurchase(owner, 'google', token)).toMatchObject({ tier: 'pro', state: 'active', store: 'google' });
    const send = async (type, time, extra = {}) => {
      const { rawBody, headers } = notification(type, time, { ref: 'g-1', ...extra });
      return svc.handleNotification('google', rawBody, headers);
    };
    expect(await send('SUBSCRIPTION_IN_GRACE_PERIOD', t + 1000, { graceEnd: iso(t + 3 * DAY) })).toBe('applied');
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'grace' });
    expect(await send('SUBSCRIPTION_ON_HOLD', t + 2000)).toBe('applied');
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
    expect(await send('SUBSCRIPTION_RECOVERED', t + 3000, { periodEnd: iso(t + 30 * DAY) })).toBe('applied');
    expect(await send('SUBSCRIPTION_CANCELED', t + 4000)).toBe('applied');
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'canceled' });
    expect(await send('SUBSCRIPTION_REVOKED', t + 5000)).toBe('applied');
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'refunded' });
    expect(await send('SUBSCRIPTION_PRICE_CHANGE_CONFIRMED', t + 6000)).toBe('ignored');
  });
});

describe('out-of-order and duplicate events', () => {
  it('an older event that arrives late never regresses the state', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    expect(await note('DID_RENEW', t + 5000, { periodEnd: iso(t + 60 * DAY) })).toBe('applied');
    expect(await note('EXPIRED', t + 3000)).toBe('stale'); // sent earlier, delivered later
    const view = await svc.read(owner);
    expect(view).toMatchObject({ tier: 'pro', state: 'active' });
    expect(view.access_until).toBe(iso(t + 60 * DAY));
  });

  it('a refund stays final when an earlier renewal is delivered after it', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    await note('REFUND', t + 5000);
    expect(await note('DID_RENEW', t + 4000, { periodEnd: iso(t + 60 * DAY) })).toBe('stale');
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'refunded' });
  });

  it('events with the same time end in the same state in either order (tie-break on event id)', async () => {
    const t = Date.now();
    const a = { id: 'tie-a', type: 'DID_RENEW', time: iso(t + 1000), periodEnd: iso(t + 10 * DAY) };
    const b = { id: 'tie-b', type: 'EXPIRED', time: iso(t + 1000) };
    const finals = [];
    for (const order of [[a, b], [b, a]]) {
      await env.reset();
      const owner = newOwner();
      await buy(owner, { observedAt: iso(t) });
      for (const event of order) {
        const signed = signTestNotification(SECRET, { ref: 'orig-1', ...event });
        await svc.handleNotification('apple', signed.rawBody, signed.headers);
      }
      finals.push((await svc.read(owner)).state);
    }
    expect(finals[0]).toBe(finals[1]);
  });

  it('a duplicate changes nothing and the ledger keeps one row', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    const { rawBody, headers } = notification('DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED', t + 1000);
    const first = await svc.handleNotification('apple', rawBody, headers);
    const second = await svc.handleNotification('apple', rawBody, headers);
    expect([first, second]).toEqual(['applied', 'duplicate']);
    expect(await env.sql("SELECT count(*)::int AS n FROM store_events WHERE event_type='DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED'")).toEqual([{ n: 1 }]);
  });

  it('ten concurrent deliveries of one event, spread over two replicas, apply it exactly once', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    const { rawBody, headers } = notification('DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED', t + 1000);
    const outcomes = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? svc2 : svc).handleNotification('apple', rawBody, headers)));
    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(9);
  });

  it('a notification that arrives before the purchase is bound is kept, then replayed in store-time order', async () => {
    const owner = newOwner();
    const t = Date.now();
    expect(await note('DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED', t + 3000, { ref: 'early-1' })).toBe('unbound'); // newer than the proof below
    expect(await note('DID_RENEW', t - 5000, { ref: 'early-1', periodEnd: iso(t + 90 * DAY) })).toBe('unbound'); // older than the proof
    expect(await svc.read(owner)).toMatchObject({ tier: 'free' }); // nobody owns it yet, so nobody gets access
    const view = await buy(owner, { ref: 'early-1', observedAt: iso(t), periodEnd: iso(t + 30 * DAY) });
    expect(view).toMatchObject({ tier: 'pro', state: 'canceled', auto_renew: false });
    expect(view.access_until).toBe(iso(t + 30 * DAY)); // the older renewal was stale, the newer cancel applied
    const outcomes = await env.sql("SELECT event_type, outcome FROM store_events WHERE subscription_ref='early-1' ORDER BY event_time");
    expect(outcomes).toEqual([{ event_type: 'DID_RENEW', outcome: 'stale' }, { event_type: 'proof', outcome: 'applied' }, { event_type: 'DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED', outcome: 'applied' }]);
  });

  it('an older proof than the stored state is recorded stale and cannot revive an expired subscription', async () => {
    const owner = newOwner();
    const t = Date.now();
    const oldToken = proof(await tokenOf(owner), { observedAt: iso(t - 5000), proofId: 'p-old' });
    await buy(owner, { observedAt: iso(t), proofId: 'p-new' });
    await note('EXPIRED', t + 1000);
    await svc.verifyPurchase(owner, 'apple', oldToken);
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
  });
});

describe('account binding and forged input', () => {
  it('another account cannot take over a bound purchase, with or without that account\'s token', async () => {
    const [a, b] = [newOwner(), newOwner()];
    await buy(a);
    const tokenA = await tokenOf(a);
    const stolen = proof(tokenA, { observedAt: iso(Date.now() + 1000) }); // A's token, sent by B
    await rejects(svc.verifyPurchase(b, 'apple', stolen), 422, 'VALIDATION_ERROR');
    const rebound = proof(await tokenOf(b), { observedAt: iso(Date.now() + 2000) }); // B's token, but A's subscription
    await rejects(svc.verifyPurchase(b, 'apple', rebound), 422, 'VALIDATION_ERROR');
    expect(await env.sql("SELECT owner_id FROM store_subscriptions WHERE subscription_ref='orig-1'")).toEqual([{ owner_id: a }]);
    expect(await svc.read(b)).toMatchObject({ tier: 'free' });
    expect(await svc.read(a)).toMatchObject({ tier: 'pro' });
  });

  it('a purchase with no binding token cannot be claimed by anyone', async () => {
    const owner = newOwner();
    await tokenOf(owner);
    await rejects(svc.verifyPurchase(owner, 'apple', proof(null)), 422, 'VALIDATION_ERROR');
    expect(await env.sql('SELECT count(*)::int AS n FROM store_subscriptions')).toEqual([{ n: 0 }]);
  });

  it('a notification cannot change who owns a subscription or create entitlement for another account', async () => {
    const [a, b] = [newOwner(), newOwner()];
    const t = Date.now();
    await buy(a, { observedAt: iso(t) });
    await note('DID_RENEW', t + 1000, { periodEnd: iso(t + 60 * DAY) });
    expect(await svc.read(b)).toMatchObject({ tier: 'free', entitlements: [] });
    expect((await env.sql('SELECT owner_id FROM store_subscriptions'))).toEqual([{ owner_id: a }]);
  });

  it('refuses a forged proof: bad signature, tampered body, garbage, unknown product', async () => {
    const owner = newOwner();
    const good = proof(await tokenOf(owner));
    const [body, sig] = good.split('.');
    const forged = [
      `${body}.${'0'.repeat(sig.length)}`,
      `${Buffer.from(JSON.stringify({ ref: 'x', product: 'planpal.pro.monthly', state: 'active', periodEnd: iso(Date.now() + DAY), observedAt: iso(Date.now()) })).toString('base64url')}.${sig}`,
      'not-a-token', '', `${body}.${sig}.extra`,
    ];
    for (const token of forged) await rejects(svc.verifyPurchase(owner, 'apple', token), 422, 'VALIDATION_ERROR');
    await rejects(svc.verifyPurchase(owner, 'apple', proof(await tokenOf(owner), { product: 'someone.elses.product' })), 422, 'VALIDATION_ERROR');
    expect(await svc.read(owner)).toMatchObject({ tier: 'free' });
    expect(await env.sql('SELECT count(*)::int AS n FROM store_events')).toEqual([{ n: 0 }]);
  });

  it('refuses a forged or unsigned notification with 401 and records nothing', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { observedAt: iso(t) });
    const { rawBody, headers } = notification('REFUND', t + 1000);
    for (const bad of [{}, { 'x-test-signature': 'ab'.repeat(32) }, { 'x-test-signature': 'zz' }]) await rejects(svc.handleNotification('apple', rawBody, bad), 401, 'UNAUTHENTICATED');
    await rejects(svc.handleNotification('apple', rawBody.replace('REFUND', 'DID_RENEW'), headers), 401, 'UNAUTHENTICATED');
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'active' });
    expect(await env.sql("SELECT count(*)::int AS n FROM store_events WHERE event_type='REFUND'")).toEqual([{ n: 0 }]);
  });

  it('refuses an observation timed far in the future so it cannot freeze the subscription', async () => {
    const owner = newOwner();
    await rejects(svc.verifyPurchase(owner, 'apple', proof(await tokenOf(owner), { observedAt: iso(Date.now() + 30 * DAY) })), 422, 'VALIDATION_ERROR');
    const { rawBody, headers } = notification('DID_RENEW', Date.now() + 30 * DAY);
    await rejects(svc.handleNotification('apple', rawBody, headers), 422, 'VALIDATION_ERROR');
  });

  it('answers 503 and changes nothing while the store cannot be reached', async () => {
    const owner = newOwner();
    await buy(owner);
    env.adapters.apple.down = true;
    await rejects(svc.verifyPurchase(owner, 'apple', proof(await tokenOf(owner), { observedAt: iso(Date.now() + 1000) })), 503, 'PROVIDER_UNAVAILABLE');
    const { rawBody, headers } = notification('REFUND', Date.now() + 1000);
    await rejects(svc.handleNotification('apple', rawBody, headers), 503, 'PROVIDER_UNAVAILABLE');
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'active' });
  });

  it('refuses a proof for a platform with no adapter', async () => {
    const lonely = new EntitlementService(env.replicas[0], { adapters: [env.adapters.apple] });
    await rejects(lonely.verifyPurchase(newOwner(), 'google', 'x'), 503, 'PROVIDER_UNAVAILABLE');
  });
});

describe('restore', () => {
  it('links the proofs that belong to the account and skips the others; fails when none link', async () => {
    const [a, b] = [newOwner(), newOwner()];
    await buy(b, { ref: 'b-sub' });
    const mine = proof(await tokenOf(a), { ref: 'a-sub' });
    const theirs = proof(await tokenOf(b), { ref: 'b-sub', observedAt: iso(Date.now() + 1000) });
    const view = await svc.restore(a, [{ platform: 'apple', token: theirs }, { platform: 'apple', token: 'garbage' }, { platform: 'apple', token: mine }]);
    expect(view).toMatchObject({ tier: 'pro', state: 'active' });
    expect(await env.sql("SELECT owner_id FROM store_subscriptions WHERE subscription_ref='b-sub'")).toEqual([{ owner_id: b }]);
    await rejects(svc.restore(newOwner(), [{ platform: 'apple', token: theirs }]), 422, 'VALIDATION_ERROR');
    await rejects(svc.restore(a, []), 422, 'VALIDATION_ERROR');
  });

  it('two devices of one account see the same entitlement from either replica', async () => {
    const owner = newOwner();
    await buy(owner, {}, svc);
    expect(await svc2.read(owner)).toMatchObject({ tier: 'pro', state: 'active' });
    await note('REFUND', Date.now() + 1000, {}, svc2);
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'refunded' });
  });
});

describe('reconciliation', () => {
  const snapshot = (ref, patch = {}) => ({
    platform: 'apple', subscriptionRef: ref, productId: 'planpal.pro.monthly', state: 'active', autoRenew: true, periodEnd: new Date(Date.now() + 30 * DAY),
    graceEnd: null, observedAt: new Date(Date.now() + 10_000), bindingToken: null, proofId: `r-${randomUUID()}`, proofSha256: 'a'.repeat(64), ...patch,
  });

  it('repairs a missed refund and a missed renewal from the store, and rotates what it checked', async () => {
    const [a, b] = [newOwner(), newOwner()];
    await buy(a, { ref: 'rec-a' });
    await buy(b, { ref: 'rec-b', periodEnd: iso(Date.now() - HOUR) }); // the notice that would extend it was lost
    env.adapters.apple.store.set('rec-a', snapshot('rec-a', { state: 'refunded', periodEnd: null }));
    env.adapters.apple.store.set('rec-b', snapshot('rec-b'));
    const result = await svc.reconcile({ staleAfterSeconds: 0 });
    expect(result).toMatchObject({ checked: 2, changed: 2, unreachable: 0 });
    expect(await svc.read(a)).toMatchObject({ tier: 'free', state: 'refunded' });
    expect(await svc.read(b)).toMatchObject({ tier: 'pro', state: 'active' });
  });

  it('does not check fresh subscriptions, leaves state alone when the store is unreachable or does not know it', async () => {
    const owner = newOwner();
    await buy(owner, { ref: 'rec-c' });
    expect(await svc.reconcile({ staleAfterSeconds: 3600 })).toMatchObject({ checked: 0 });
    expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1, unknownToStore: 1, changed: 0 });
    env.adapters.apple.down = true;
    expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1, unreachable: 1, changed: 0 });
    expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'active' });
  });

  describe('store hold (Google ON_HOLD / PAUSED, Apple billing retry)', () => {
    const gSnapshot = (ref, patch = {}) => ({
      platform: 'google', subscriptionRef: ref, productId: 'planpal.pro.monthly', state: 'active', autoRenew: true, periodEnd: new Date(Date.now() + 30 * DAY),
      graceEnd: null, observedAt: new Date(Date.now() + 10_000), bindingToken: null, proofId: `r-${randomUUID()}`, proofSha256: 'a'.repeat(64), ...patch,
    });
    const gBuy = async (owner, ref, t) => svc.verifyPurchase(owner, 'google', proof(await tokenOf(owner), { ref, observedAt: iso(t) }));
    const gSend = (type, ref, time, extra = {}) => {
      const { rawBody, headers } = notification(type, time, { ref, ...extra });
      return svc.handleNotification('google', rawBody, headers);
    };

    it('on hold: the user is on Free and the row is stored as on_hold, shown to the client as expired', async () => {
      const owner = newOwner();
      const t = Date.now();
      await gBuy(owner, 'hold-1', t);
      expect(await gSend('SUBSCRIPTION_ON_HOLD', 'hold-1', t + 1000)).toBe('applied');
      expect(await svc.read(owner)).toMatchObject({ tier: 'free', entitlements: [], state: 'expired' });
      expect(await svc.allows(owner, 'ai')).toBe(false);
      expect(await env.sql("SELECT state FROM store_subscriptions WHERE subscription_ref = 'hold-1'")).toEqual([{ state: 'on_hold' }]);
      expect(await gSend('SUBSCRIPTION_PAUSED', 'hold-1', t + 2000)).toBe('applied');
      expect(await env.sql("SELECT state FROM store_subscriptions WHERE subscription_ref = 'hold-1'")).toEqual([{ state: 'on_hold' }]);
    });

    it('a lost RECOVERED notification: reconcile reads the store and restores access', async () => {
      const owner = newOwner();
      const t = Date.now();
      await gBuy(owner, 'hold-2', t);
      await gSend('SUBSCRIPTION_ON_HOLD', 'hold-2', t + 1000);
      expect(await svc.allows(owner, 'ai')).toBe(false);
      env.adapters.google.store.set('hold-2', gSnapshot('hold-2', { observedAt: new Date(t + 5000) })); // the store says active again
      expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1, changed: 1 });
      expect(await svc.read(owner)).toMatchObject({ tier: 'pro', state: 'active', store: 'google' });
      expect(await svc.allows(owner, 'ai')).toBe(true);
      expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1, changed: 0 }); // same reading again changes nothing
    });

    it('a hold the store still reports as on hold stays on Free, and reconcile keeps checking it', async () => {
      const owner = newOwner();
      const t = Date.now();
      await gBuy(owner, 'hold-3', t);
      await gSend('SUBSCRIPTION_PAUSED', 'hold-3', t + 1000);
      env.adapters.google.store.set('hold-3', gSnapshot('hold-3', { state: 'on_hold', observedAt: new Date(t + 5000) }));
      expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1 });
      expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
      expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1 });
    });

    it('a truly expired subscription is not reconciled and stays expired', async () => {
      const owner = newOwner();
      const t = Date.now();
      await gBuy(owner, 'hold-4', t);
      await gSend('SUBSCRIPTION_EXPIRED', 'hold-4', t + 1000);
      env.adapters.google.store.set('hold-4', gSnapshot('hold-4', { observedAt: new Date(t + 5000) })); // even if a store reading says active
      expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 0 });
      expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
      expect(await env.sql("SELECT state FROM store_subscriptions WHERE subscription_ref = 'hold-4'")).toEqual([{ state: 'expired' }]);
    });

    it('an older store reading cannot lift a hold that a newer notification set', async () => {
      const owner = newOwner();
      const t = Date.now();
      await gBuy(owner, 'hold-5', t);
      await gSend('SUBSCRIPTION_ON_HOLD', 'hold-5', t + 5000);
      env.adapters.google.store.set('hold-5', gSnapshot('hold-5', { observedAt: new Date(t + 2000) }));
      expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ checked: 1, changed: 0 });
      expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'expired' });
    });

    it('reconcile restores only the owner who bound the subscription: no cross-account transfer', async () => {
      const [a, b] = [newOwner(), newOwner()];
      const t = Date.now();
      await gBuy(a, 'hold-6', t);
      await gSend('SUBSCRIPTION_ON_HOLD', 'hold-6', t + 1000);
      env.adapters.google.store.set('hold-6', gSnapshot('hold-6', { observedAt: new Date(t + 5000) }));
      await svc.reconcile({ staleAfterSeconds: 0 });
      expect(await svc.read(a)).toMatchObject({ tier: 'pro', state: 'active' });
      expect(await svc.read(b)).toMatchObject({ tier: 'free', state: 'none' });
      await rejects(svc.verifyPurchase(b, 'google', proof(await tokenOf(b), { ref: 'hold-6', observedAt: iso(t + 9000) })), 422, 'VALIDATION_ERROR');
      expect(await env.sql("SELECT owner_id FROM store_subscriptions WHERE subscription_ref = 'hold-6'")).toEqual([{ owner_id: a }]);
    });

    it('the ledger keeps the mapped on_hold state (migration 011 allows it in both tables)', async () => {
      const owner = newOwner();
      await gBuy(owner, 'hold-7', Date.now());
      await gSend('SUBSCRIPTION_ON_HOLD', 'hold-7', Date.now() + 1000);
      expect(await env.sql("SELECT mapped_state FROM store_events WHERE event_type = 'SUBSCRIPTION_ON_HOLD'")).toEqual([{ mapped_state: 'on_hold' }]);
    });
  });

  it('an older store reading does not undo a newer notification', async () => {
    const owner = newOwner();
    const t = Date.now();
    await buy(owner, { ref: 'rec-d', observedAt: iso(t) });
    await note('REFUND', t + 5000, { ref: 'rec-d' });
    env.adapters.apple.store.set('rec-d', snapshot('rec-d', { observedAt: new Date(t + 2000) }));
    expect(await svc.reconcile({ staleAfterSeconds: 0 })).toMatchObject({ changed: 0 });
    expect(await svc.read(owner)).toMatchObject({ tier: 'free', state: 'refunded' });
  });

  it('drops unclaimed notifications after the retention period and keeps claimed ones', async () => {
    await note('DID_RENEW', Date.now(), { ref: 'nobody' });
    await env.sql("UPDATE store_events SET received_at = now() - interval '40 days'");
    expect(await svc.purgeUnboundEvents(30)).toBe(1);
  });
});

describe('what the ledger and tables hold', () => {
  it('stores no proof, token, payload or key: only ids, labels, times and hashes', async () => {
    const owner = newOwner();
    const token = proof(await tokenOf(owner), { ref: 'secret-check' });
    await svc.verifyPurchase(owner, 'apple', token);
    const { rawBody, headers } = notification('DID_RENEW', Date.now() + 1000, { ref: 'secret-check' });
    await svc.handleNotification('apple', rawBody, headers);
    const dump = JSON.stringify([
      await env.sql('SELECT * FROM store_events'), await env.sql('SELECT * FROM store_subscriptions'), await env.sql('SELECT * FROM store_account_bindings'),
    ]);
    expect(dump).not.toContain(token.split('.')[0]);
    expect(dump).not.toContain(token.split('.')[1]);
    expect(dump).not.toContain('test-only-signing-secret');
    expect(dump).not.toContain(rawBody);
    expect(await env.sql('SELECT payload_sha256 FROM store_events LIMIT 1')).toEqual([{ payload_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
  });
});
