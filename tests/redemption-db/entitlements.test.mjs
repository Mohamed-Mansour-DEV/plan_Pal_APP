import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EntitlementService } from '../../apps/api/src/modules/entitlements/service.ts';
import { TestStoreAdapter } from '../../apps/api/src/modules/entitlements/test-adapter.ts';
import { confirmRedemptionFromStoreEvent, subscriberStateFor } from '../../apps/api/src/modules/referral/redemption.ts';
import { DAY, PRODUCTS, SECRET, notification, proof } from '../entitlements-db/helpers.mjs';
import { createEnv, days } from './helpers.mjs';

// DC-060 with the merged DC-056: the subscriber state and the account binding come from the verified entitlement rows,
// and a redemption is confirmed only by an authenticated store event that the entitlement service applied.
let env; let entitlements; let db;
beforeAll(async () => {
  env = await createEnv();
  await env.seedOffers({ platform: 'google', territory: 'US', change: row => ({ ...row, states: ['new_or_free', 'active', 'expired'] }) });
  db = env.database;
  const adapters = [new TestStoreAdapter('apple', SECRET), new TestStoreAdapter('google', SECRET)];
  entitlements = new EntitlementService(db, { adapters, products: PRODUCTS, onOfferRedeemed: confirmRedemptionFromStoreEvent });
});
afterAll(async () => { await env?.drop(); });
const a = () => env.redeem[0];
const NOW = days(15);
const ask = (owner, extra = {}) => a().reserveForAccount(owner, { idempotencyKey: `req-${randomUUID()}`, platform: 'google', productKey: 'pro_monthly', territory: 'US', ...extra }, NOW);
/** The referrer buys their own subscription through DC-056: binding token, then a verified proof. */
async function subscribed(owner, ref = `orig-${randomUUID().slice(0, 8)}`, overrides = {}) {
  const view = await entitlements.read(owner);
  await entitlements.verifyPurchase(owner, 'google', proof(view.account_binding_token, { ref, ...overrides }));
  return ref;
}
const redeemedEvent = (ref, redemption, offer) => notification('SUBSCRIPTION_RENEWED', Date.now(), { ref, redemption: { id: redemption, offer } });

describe('subscriber state comes from the verified entitlement, not from the client', () => {
  it('maps none, pending, active, canceled, grace, on hold, expired and refunded', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    const state = () => db.transaction(client => subscriberStateFor(client, owner));
    expect(await state()).toBe('new_or_free');
    const ref = await subscribed(owner);
    expect(await state()).toBe('active');
    const set = async (state, extra = '') => env.sql(`UPDATE store_subscriptions SET state='${state}' ${extra} WHERE owner_id=$1`, [owner]);
    await set('canceled'); expect(await state()).toBe('active'); // paid period still running
    await set('grace', ", grace_end = now() + interval '3 days'"); expect(await state()).toBe('grace_or_billing_retry');
    await set('on_hold'); expect(await state()).toBe('grace_or_billing_retry');
    await set('pending'); expect(await state()).toBe('new_or_free');
    await set('expired'); expect(await state()).toBe('expired');
    await set('refunded'); expect(await state()).toBe('expired');
    await set('active', ", period_end = now() - interval '1 day'"); expect(await state()).toBe('expired'); // the clock, not the label
    expect(ref).toBeTruthy();
  });

  it('refuses a reward for a subscriber state the verified offer does not allow, whatever the app says', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    await subscribed(owner);
    await env.sql("UPDATE store_subscriptions SET state='grace', grace_end = now() + interval '3 days' WHERE owner_id=$1", [owner]);
    await expect(ask(owner)).rejects.toMatchObject({ message: 'This reward cannot be applied to the current subscription state.' });
  });

  it('reserves for a free account, and passes the account binding token to the signer', async () => {
    env.signer.calls.length = 0;
    const owner = (await env.creditedReferrer(1)).owner;
    const offer = await ask(owner);
    expect(offer.outcome).toBe('reserved');
    expect(offer.redemption.state).toBe('reserved');
    const token = (await entitlements.read(owner)).account_binding_token;
    expect(env.signer.calls.at(-1).accountBinding).toBe(token);
  });
});

describe('confirmation arrives only through the authenticated store event', () => {
  it('consumes on a verified redemption event, once, across replicas and replays', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    const ref = await subscribed(owner);
    const offer = await ask(owner);
    const note = redeemedEvent(ref, offer.redemption.id, offer.redemption.offerRef);
    expect(await entitlements.handleNotification('google', note.rawBody, note.headers)).toBeDefined();
    expect((await a().get(owner, offer.redemption.id)).state).toBe('consumed');
    expect(await entitlements.handleNotification('google', note.rawBody, note.headers)).toBe('duplicate');
    const second = redeemedEvent(ref, offer.redemption.id, offer.redemption.offerRef);
    await entitlements.handleNotification('google', second.rawBody, second.headers);
    expect((await env.events(owner)).map(e => e.event)).toEqual(['reserved', 'confirmed', 'duplicate_store_redemption']);
    expect((await ask(owner)).outcome).toBe('already_redeemed');
  });

  it('does not consume for a different offer, a forged signature, or another account\'s subscription', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    const ref = await subscribed(owner);
    const offer = await ask(owner);
    const wrong = redeemedEvent(ref, offer.redemption.id, 'some-other-offer');
    await entitlements.handleNotification('google', wrong.rawBody, wrong.headers);
    const forged = redeemedEvent(ref, offer.redemption.id, offer.redemption.offerRef);
    await expect(entitlements.handleNotification('google', forged.rawBody, { 'x-test-signature': '0'.repeat(64) })).rejects.toMatchObject({ status: 401 });
    const stranger = (await env.creditedReferrer(1)).owner;
    const strangerRef = await subscribed(stranger);
    const stolen = redeemedEvent(strangerRef, offer.redemption.id, offer.redemption.offerRef);
    await entitlements.handleNotification('google', stolen.rawBody, stolen.headers);
    expect((await a().get(owner, offer.redemption.id)).state).toBe('reserved');
    expect((await env.events(owner)).map(e => e.event)).toEqual(['reserved', 'offer_mismatch']);
  });

  it('ignores a malformed reservation id in a store event', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    const ref = await subscribed(owner);
    const note = redeemedEvent(ref, "x'; DROP TABLE referral_redemptions; --", 'offer');
    await entitlements.handleNotification('google', note.rawBody, note.headers);
    expect((await env.sql('SELECT count(*)::int AS n FROM referral_redemptions'))[0].n).toBeGreaterThan(0);
  });

  it('confirms on a stale lifecycle event too: a redemption is a fact, not a state', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    const ref = await subscribed(owner);
    const offer = await ask(owner);
    const old = notification('SUBSCRIPTION_RENEWED', Date.now() - 400 * DAY, { ref, redemption: { id: offer.redemption.id, offer: offer.redemption.offerRef } });
    expect(await entitlements.handleNotification('google', old.rawBody, old.headers)).toBe('stale');
    expect((await a().get(owner, offer.redemption.id)).state).toBe('consumed');
  });

  it('an event for an unbound subscription confirms nothing (no owner to confirm for)', async () => {
    const owner = (await env.creditedReferrer(1)).owner;
    const offer = await ask(owner);
    const note = redeemedEvent(`orphan-${randomUUID().slice(0, 8)}`, offer.redemption.id, offer.redemption.offerRef);
    expect(await entitlements.handleNotification('google', note.rawBody, note.headers)).toBe('unbound');
    expect((await a().get(owner, offer.redemption.id)).state).toBe('reserved');
  });
});
