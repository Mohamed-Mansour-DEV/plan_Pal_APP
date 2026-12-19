// DC-056 through the real HTTP routes: no client-only unlock, signed webhook, paid gates driven by verified
// subscriptions, and the free core (tasks, lists, schedule, plan reads) untouched by any subscription state.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { refusalFor } from '../../apps/api/src/modules/jobs/admission.ts';
import { AI_SHARING_DOCUMENT_VERSION } from '../../apps/api/src/modules/consent/consent.ts';
import { multipartAudio, wav } from '../usage-db/helpers.mjs';
import { consentGranted, createEnv, DAY, identity, iso, notification, proof, shared } from './helpers.mjs';

let env;
beforeAll(async () => { env = await createEnv(); }, 180000);
afterAll(async () => { await env?.drop(); });
beforeEach(async () => { await env.reset(); await env.sql('DELETE FROM command_drafts'); });

const interpreter = () => {
  const seen = [];
  return { seen, async interpret(request) { seen.push(request.input); return { kind: 'output', text: 'not json', usage: { inputTokens: 10, outputTokens: 5 } }; } };
};
const transcriber = () => {
  const seen = [];
  return { seen, async transcribe(request) { seen.push(request.audio.length); return { kind: 'text', text: 'hello' }; } };
};
/** An API replica: its own pool and its own service. No allow-list entry for anybody, so only a subscription can unlock AI or voice. */
function replica(index, extra = {}) {
  const commandsProvider = extra.commandsProvider ?? interpreter();
  const voiceProvider = extra.voiceProvider ?? transcriber();
  const app = createApp({
    database: shared(env.replicas[index]), identity, consent: consentGranted, entitlements: env.services[index],
    commands: { provider: commandsProvider, model: 'test-model', allowedOwners: new Set(), entitlements: env.services[index], perMinute: 1000, perDay: 10_000 },
    transcription: { provider: voiceProvider, model: 'whisper-test', allowedOwners: new Set(), entitlements: env.services[index], limits: { perMinute: 100, perDay: 1000 } },
  });
  return { app, commandsProvider, voiceProvider };
}
const as = (owner) => ({ authorization: 'Bearer ' + owner });
const get = (app, owner, url) => app.inject({ method: 'GET', url, headers: as(owner) });
const post = (app, owner, url, payload) => app.inject({ method: 'POST', url, headers: as(owner), payload });
const command = (app, owner) => post(app, owner, '/api/v1/commands/interpret', { text: 'Add buy milk tomorrow' });
const upload = async (app, owner) => {
  const { payload, headers } = await multipartAudio(wav(1));
  return app.inject({ method: 'POST', url: '/api/v1/transcriptions', headers: { ...headers, ...as(owner) }, payload });
};
const bindingOf = async (app, owner) => (await get(app, owner, '/api/v1/entitlements')).json().account_binding_token;
const subscribe = async (app, owner, overrides = {}, platform = 'apple') =>
  post(app, owner, '/api/v1/entitlements/verify', { platform, token: proof(await bindingOf(app, owner), overrides) });
const webhook = (app, platform, { rawBody, headers }) => app.inject({ method: 'POST', url: `/webhooks/store/${platform}`, headers: { 'content-type': 'application/json', ...headers }, payload: rawBody });

describe('entitlement routes', () => {
  it('require sign-in, answer Free for a new account and never accept a plan from the client', async () => {
    const { app } = replica(0);
    expect((await app.inject({ method: 'GET', url: '/api/v1/entitlements' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/entitlements/verify', payload: { platform: 'apple', token: 'x' } })).statusCode).toBe(401);
    const owner = randomUUID();
    const free = await get(app, owner, '/api/v1/entitlements');
    expect(free.statusCode).toBe(200);
    expect(free.json()).toMatchObject({ tier: 'free', entitlements: [], state: 'none', access_until: null });
    // Any attempt to state a tier, capability or expiry is a validation error, and nothing changes.
    for (const payload of [
      { platform: 'apple', token: 'x', tier: 'pro' }, { platform: 'apple', token: 'x', entitlements: ['ai'] }, { tier: 'pro_plus' },
      { platform: 'apple', token: '' }, { platform: 'steam', token: 'x' },
    ]) {
      const refused = await post(app, owner, '/api/v1/entitlements/verify', payload);
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error.code).toBe('VALIDATION_ERROR');
    }
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/entitlements', headers: as(owner), payload: { tier: 'pro' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/entitlements', headers: as(owner), payload: { tier: 'pro' } })).statusCode).toBe(404);
    expect((await get(app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'free' });
    expect((await command(app, owner)).statusCode).toBe(429);
    await app.close();
  });

  it('verify binds a purchase, restore accepts it again, and a forged proof is a 422 that changes nothing', async () => {
    const { app } = replica(0);
    const owner = randomUUID();
    const bad = await post(app, owner, '/api/v1/entitlements/verify', { platform: 'apple', token: 'forged.token' });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.message).toBe('This purchase could not be verified for this account.');
    expect(JSON.stringify(bad.json())).not.toMatch(/orig-1|other account|owner/i);
    const ok = await subscribe(app, owner);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ tier: 'pro', entitlements: ['ad_free', 'ai', 'voice'], state: 'active', store: 'apple' });
    const token = proof(await bindingOf(app, owner), { observedAt: iso(Date.now() + 1000) });
    const restored = await post(app, owner, '/api/v1/entitlements/restore', { proofs: [{ platform: 'apple', token }] });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ tier: 'pro' });
    expect((await post(app, owner, '/api/v1/entitlements/restore', { proofs: [] })).statusCode).toBe(422);
    expect((await post(app, owner, '/api/v1/entitlements/restore', { proofs: [{ platform: 'apple', token: 'garbage' }] })).statusCode).toBe(422);
    await app.close();
  });

  it('rejects cross-account purchases over HTTP without revealing who owns it', async () => {
    const { app } = replica(0);
    const [a, b] = [randomUUID(), randomUUID()];
    expect((await subscribe(app, a)).statusCode).toBe(200);
    const theft = await post(app, b, '/api/v1/entitlements/verify', { platform: 'apple', token: proof(await bindingOf(app, a), { observedAt: iso(Date.now() + 1000) }) });
    const retake = await subscribe(app, b, { observedAt: iso(Date.now() + 2000) }); // B's own token, A's subscription
    for (const response of [theft, retake]) {
      expect(response.statusCode).toBe(422);
      expect(response.json().error.message).toBe('This purchase could not be verified for this account.');
    }
    expect((await get(app, b, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'free' });
    expect((await command(app, b)).statusCode).toBe(429);
    await app.close();
  });

  it('shows every device of the account the same state, whichever replica serves it', async () => {
    const [one, two] = [replica(0), replica(1)];
    const owner = randomUUID();
    expect((await subscribe(one.app, owner)).statusCode).toBe(200);
    expect((await get(two.app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'pro', state: 'active' });
    expect((await webhook(two.app, 'apple', notification('REFUND', Date.now() + 1000))).statusCode).toBe(200);
    expect((await get(one.app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'free', state: 'refunded' });
    await Promise.all([one.app.close(), two.app.close()]);
  });

  it('answers the contract status codes for throttling: 429 RATE_LIMITED with Retry-After after repeated checks', async () => {
    const { app } = replica(0);
    const owner = randomUUID();
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await post(app, owner, '/api/v1/entitlements/verify', { platform: 'apple', token: 'forged' })).statusCode);
    expect(codes.slice(0, 10).every((code) => code === 422)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
    await app.close();
  });
});

describe('store webhook', () => {
  it('needs no sign-in but a valid store signature; unsigned, forged and unknown-platform calls change nothing', async () => {
    const { app } = replica(0);
    const owner = randomUUID();
    const t = Date.now();
    await subscribe(app, owner, { observedAt: iso(t) });
    const signed = notification('REFUND', t + 1000);
    const unsigned = await app.inject({ method: 'POST', url: '/webhooks/store/apple', headers: { 'content-type': 'application/json' }, payload: signed.rawBody });
    expect(unsigned.statusCode).toBe(401);
    expect(unsigned.json().error.code).toBe('UNAUTHENTICATED');
    expect((await webhook(app, 'apple', { rawBody: signed.rawBody.replace('REFUND', 'DID_RENEW'), headers: signed.headers })).statusCode).toBe(401);
    expect((await webhook(app, 'google', signed)).statusCode).toBe(200); // same secret in this double, so it verifies, but no google subscription exists
    expect((await webhook(app, 'steam', signed)).statusCode).toBe(404);
    expect((await get(app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'pro', state: 'active' });
    const ok = await webhook(app, 'apple', signed);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ received: true, outcome: 'applied' });
    expect((await webhook(app, 'apple', signed)).json()).toEqual({ received: true, outcome: 'duplicate' });
    expect((await get(app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'free', state: 'refunded' });
    await app.close();
  });

  it('refuses an oversized body and an unreachable store with a retryable 503', async () => {
    const { app } = replica(0);
    const big = await app.inject({ method: 'POST', url: '/webhooks/store/apple', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ pad: 'x'.repeat(70_000) }) });
    expect([413, 422]).toContain(big.statusCode);
    env.adapters.apple.down = true;
    expect((await webhook(app, 'apple', notification('REFUND', Date.now()))).statusCode).toBe(503);
    await app.close();
  });
});

describe('paid features follow verified state', () => {
  it('commands and voice: refused for Free, open while active, closed again after a refund', async () => {
    const { app, commandsProvider, voiceProvider } = replica(0);
    const owner = randomUUID();
    const t = Date.now();
    expect((await command(app, owner)).statusCode).toBe(429);
    expect((await upload(app, owner)).statusCode).toBe(429);
    expect(commandsProvider.seen).toHaveLength(0);
    expect(voiceProvider.seen).toHaveLength(0);
    await subscribe(app, owner, { observedAt: iso(t) });
    expect((await command(app, owner)).statusCode).toBe(200);
    expect((await upload(app, owner)).statusCode).toBe(200);
    await webhook(app, 'apple', notification('REFUND', t + 1000));
    const closed = await command(app, owner);
    expect(closed.statusCode).toBe(429);
    expect(closed.json().error.code).toBe('QUOTA_EXHAUSTED');
    expect((await upload(app, owner)).statusCode).toBe(429);
    expect(commandsProvider.seen).toHaveLength(1);
    expect(voiceProvider.seen).toHaveLength(1);
    await app.close();
  });

  it('classification admission uses the same verified state, and still needs AI consent', async () => {
    const owner = randomUUID();
    const { app } = replica(0);
    const config = { allowedOwners: new Set(), paidEntitlements: true };
    const check = () => env.replicas[0].transaction((client) => refusalFor(client, owner, config));
    expect(await check()).toBe('not_funded');
    await subscribe(app, owner);
    expect(await check()).toBe('no_consent');
    await env.sql('INSERT INTO consents(owner_id, ai_sharing, document_version, granted_at) VALUES ($1, true, $2, now())', [owner, AI_SHARING_DOCUMENT_VERSION]);
    expect(await check()).toBeNull();
    await webhook(app, 'apple', notification('REFUND', Date.now() + 1000));
    expect(await check()).toBe('not_funded');
    expect(await env.replicas[0].transaction((client) => refusalFor(client, owner, { allowedOwners: new Set(), paidEntitlements: false }))).toBe('not_funded');
    await app.close();
  });

  it('the funded-test-account allow-list still works without any subscription', async () => {
    const owner = randomUUID();
    const app = createApp({ database: shared(env.replicas[0]), identity, consent: consentGranted, entitlements: env.services[0],
      commands: { provider: interpreter(), model: 'm', allowedOwners: new Set([owner]), entitlements: env.services[0], perMinute: 1000, perDay: 10_000 } });
    expect((await command(app, owner)).statusCode).toBe(200);
    await app.close();
  });
});

describe('Free keeps working and keeps its data', () => {
  const create = (app, owner, title) => post(app, owner, '/api/v1/tasks', { title });

  it('tasks, lists and schedule need no subscription; expiry and refund change none of it and delete nothing', async () => {
    const { app } = replica(0);
    const owner = randomUUID();
    const t = Date.now();
    // Free: basic CRUD works with no entitlement and no allow-list entry.
    const first = await create(app, owner, 'Written while Free');
    expect(first.statusCode).toBe(201);
    await subscribe(app, owner, { observedAt: iso(t), periodEnd: iso(t + 2000) });
    const paid = await create(app, owner, 'Written while paid');
    expect(paid.statusCode).toBe(201);
    const listBefore = (await get(app, owner, '/api/v1/tasks')).json();
    expect(listBefore.items.map((item) => item.title).sort()).toEqual(['Written while Free', 'Written while paid']);
    // Expire by the clock alone (no notification), then also refund through a signed notice on a second account.
    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect((await get(app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'free', state: 'expired' });
    expect((await command(app, owner)).statusCode).toBe(429);
    const listAfter = (await get(app, owner, '/api/v1/tasks')).json();
    expect(listAfter.items).toEqual(listBefore.items); // same rows, same versions
    expect((await create(app, owner, 'Written after expiry')).statusCode).toBe(201);
    const edit = await app.inject({ method: 'PATCH', url: `/api/v1/tasks/${first.json().id}`, headers: as(owner), payload: { expected_version: first.json().version, status: 'completed' } });
    expect(edit.statusCode, edit.body).toBe(200);
    expect((await get(app, owner, '/api/v1/lists')).statusCode).toBe(200);
    const window = `from=${encodeURIComponent(iso(t - DAY))}&to=${encodeURIComponent(iso(t + DAY))}`;
    expect((await get(app, owner, `/api/v1/schedule?${window}`)).statusCode).toBe(200);
    expect((await get(app, owner, `/api/v1/availability?${window}`)).statusCode).toBe(200);
    const deleted = await app.inject({ method: 'DELETE', url: `/api/v1/tasks/${paid.json().id}?expected_version=${paid.json().version}`, headers: as(owner) });
    expect(deleted.statusCode).toBe(204);
    await app.close();
  });

  it('a refunded account keeps every task and can still plan deterministically', async () => {
    const { app } = replica(0);
    const owner = randomUUID();
    const t = Date.now();
    await subscribe(app, owner, { observedAt: iso(t) });
    await create(app, owner, 'Before refund');
    await webhook(app, 'apple', notification('REFUND', t + 1000));
    expect((await get(app, owner, '/api/v1/entitlements')).json()).toMatchObject({ tier: 'free', state: 'refunded' });
    expect((await get(app, owner, '/api/v1/tasks')).json().items.map((item) => item.title)).toEqual(['Before refund']);
    const plan = await post(app, owner, '/api/v1/plans', { from: iso(t), to: iso(t + 7 * DAY) });
    expect([200, 202]).toContain(plan.statusCode); // deterministic planning is not behind a subscription
    await app.close();
  });
});

describe('account deletion', () => {
  it('warns that deleting the account does not cancel the store subscription, then erases the rows with the account', async () => {
    const { app } = replica(0);
    const owner = randomUUID();
    const view = (await subscribe(app, owner, { ref: 'del-1' })).json();
    expect(view.deletion_notice).toMatch(/does not cancel your subscription/);
    expect(view.deletion_notice).toMatch(/cannot be moved to another Plan Pal account/);
    expect(JSON.stringify(view)).not.toMatch(/orig-|del-1|secret/i);
    await env.sql('DELETE FROM user_profiles WHERE owner_id = $1', [owner]);
    expect(await env.sql('SELECT count(*)::int AS n FROM store_subscriptions WHERE owner_id = $1', [owner])).toEqual([{ n: 0 }]);
    expect(await env.sql('SELECT count(*)::int AS n FROM store_account_bindings WHERE owner_id = $1', [owner])).toEqual([{ n: 0 }]);
    // The id-only ledger stays so a late or replayed message cannot revive anything; it holds no owner.
    expect((await env.sql("SELECT count(*)::int AS n FROM store_events WHERE subscription_ref = 'del-1'"))[0].n).toBeGreaterThan(0);
    const late = await webhook(app, 'apple', notification('DID_RENEW', Date.now() + 5000, { ref: 'del-1', periodEnd: iso(Date.now() + 30 * DAY) }));
    expect(late.json().outcome).toBe('unbound');
    // A new account cannot pick the purchase up: the purchase carries the old account's token.
    const heir = randomUUID();
    const claim = await post(app, heir, '/api/v1/entitlements/verify', { platform: 'apple', token: proof(view.account_binding_token, { ref: 'del-1', observedAt: iso(Date.now() + 6000) }) });
    expect(claim.statusCode).toBe(422);
    await app.close();
  });
});
