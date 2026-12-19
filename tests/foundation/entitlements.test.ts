/**
 * DC-056 without a database: the explicit lifecycle mapping, access rules, configuration, the signed test double,
 * and guards that keep the free core independent of subscriptions.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigurationError } from '../../apps/api/src/config.js';
import { assertTestAdapterAllowed, entitlementsEnabled, readProductMap } from '../../apps/api/src/modules/entitlements/config.js';
import {
  APPLE_NOTIFICATION_MAP, effectiveState, GOOGLE_NOTIFICATION_MAP, grantsAccess, LIFECYCLE_STATES, mapNotification, nextRow, TIER_CAPABILITIES, tiersWith,
  type Lifecycle, type StoreEvent, type SubscriptionRow,
} from '../../apps/api/src/modules/entitlements/lifecycle.js';
import { signTestNotification, signTestProof, TestStoreAdapter, TEST_SIGNATURE_HEADER } from '../../apps/api/src/modules/entitlements/test-adapter.js';
import { commandsConfig } from '../../apps/api/src/modules/commands/config.js';
import { classificationJobsConfig } from '../../apps/api/src/modules/jobs/config.js';
import { transcriptionConfig } from '../../apps/api/src/modules/transcription/config.js';
import { mayUsePaidFeature } from '../../apps/api/src/modules/entitlements/gate.js';

const now = new Date('2026-12-18T12:00:00Z');
const future = new Date(now.getTime() + 86_400_000);
const past = new Date(now.getTime() - 86_400_000);
const owner = '10000000-0000-4000-8000-000000000001';

describe('lifecycle and access', () => {
  const row = (state: Lifecycle, patch: Partial<SubscriptionRow> = {}) => ({ state, period_end: future, grace_end: null, ...patch });

  it('has the six explicit states', () => {
    expect([...LIFECYCLE_STATES]).toEqual(['pending', 'active', 'grace', 'canceled', 'refunded', 'on_hold', 'expired']);
  });

  it('grants access only for active, canceled and grace, and only before the relevant end', () => {
    expect(grantsAccess(row('pending'), now)).toBe(false);
    expect(grantsAccess(row('active'), now)).toBe(true);
    expect(grantsAccess(row('canceled'), now)).toBe(true);
    expect(grantsAccess(row('refunded'), now)).toBe(false);
    expect(grantsAccess(row('expired'), now)).toBe(false);
    expect(grantsAccess(row('on_hold', { period_end: future }), now)).toBe(false);
    expect(effectiveState(row('on_hold', { period_end: future }), now)).toBe('expired');
    expect(grantsAccess(row('active', { period_end: past }), now)).toBe(false);
    expect(grantsAccess(row('active', { period_end: now }), now)).toBe(false); // the end instant is already over
    expect(grantsAccess(row('active', { period_end: null }), now)).toBe(false); // no end time: fail closed
    expect(grantsAccess(row('grace', { period_end: past, grace_end: future }), now)).toBe(true);
    expect(grantsAccess(row('grace', { period_end: future, grace_end: past }), now)).toBe(false);
    expect(grantsAccess(row('grace', { grace_end: null }), now)).toBe(false);
  });

  it('shows a lapsed running state as expired', () => {
    expect(effectiveState(row('active', { period_end: past }), now)).toBe('expired');
    expect(effectiveState(row('canceled', { period_end: past }), now)).toBe('expired');
    expect(effectiveState(row('grace', { grace_end: past }), now)).toBe('expired');
    expect(effectiveState(row('refunded', { period_end: future }), now)).toBe('refunded');
    expect(effectiveState(row('pending', { period_end: null }), now)).toBe('pending');
  });

  it('gives AI, voice and ad-free to both paid tiers and nothing to Free', () => {
    expect(TIER_CAPABILITIES.pro).toEqual(['ai', 'voice', 'ad_free']);
    expect(TIER_CAPABILITIES.pro_plus).toEqual(['ai', 'voice', 'ad_free']);
    for (const capability of ['ai', 'voice', 'ad_free'] as const) expect(tiersWith(capability)).toEqual(['pro', 'pro_plus']);
    expect(Object.keys(TIER_CAPABILITIES)).not.toContain('free');
  });
});

describe('notification mapping', () => {
  it('maps every Apple notification explicitly', () => {
    expect(mapNotification('apple', 'SUBSCRIBED')).toBe('active');
    expect(mapNotification('apple', 'DID_RENEW')).toBe('active');
    expect(mapNotification('apple', 'DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED')).toBe('canceled');
    expect(mapNotification('apple', 'DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_ENABLED')).toBe('active');
    expect(mapNotification('apple', 'DID_FAIL_TO_RENEW:GRACE_PERIOD')).toBe('grace');
    expect(mapNotification('apple', 'DID_FAIL_TO_RENEW')).toBe('on_hold');
    expect(mapNotification('apple', 'DID_FAIL_TO_RENEW:BILLING_RETRY')).toBe('on_hold'); // unlisted subtype falls back to the bare type
    expect(mapNotification('apple', 'GRACE_PERIOD_EXPIRED')).toBe('expired');
    expect(mapNotification('apple', 'EXPIRED')).toBe('expired');
    expect(mapNotification('apple', 'REFUND')).toBe('refunded');
    expect(mapNotification('apple', 'REVOKE')).toBe('refunded');
    expect(mapNotification('apple', 'PRICE_INCREASE')).toBeNull();
  });

  it('maps every Google notification explicitly', () => {
    const expected: Record<string, Lifecycle | null> = {
      SUBSCRIPTION_PURCHASED: 'active', SUBSCRIPTION_RENEWED: 'active', SUBSCRIPTION_RECOVERED: 'active', SUBSCRIPTION_RESTARTED: 'active',
      SUBSCRIPTION_DEFERRED: 'active', SUBSCRIPTION_CANCELED: 'canceled', SUBSCRIPTION_IN_GRACE_PERIOD: 'grace', SUBSCRIPTION_ON_HOLD: 'on_hold',
      SUBSCRIPTION_PAUSED: 'on_hold', SUBSCRIPTION_EXPIRED: 'expired', SUBSCRIPTION_REVOKED: 'refunded', SUBSCRIPTION_PENDING_PURCHASE_CANCELED: 'expired',
    };
    for (const [type, state] of Object.entries(expected)) expect(mapNotification('google', type), type).toBe(state);
    expect(mapNotification('google', 'SUBSCRIPTION_PRICE_CHANGE_CONFIRMED')).toBeNull();
  });

  it('never grants access for an unknown or prototype-named type, or one from the other platform', () => {
    for (const type of ['', 'UNKNOWN', '__proto__', 'constructor', 'toString', 'hasOwnProperty:x']) {
      expect(mapNotification('apple', type), type).toBeNull();
      expect(mapNotification('google', type), type).toBeNull();
    }
    expect(mapNotification('apple', 'SUBSCRIPTION_PURCHASED')).toBeNull();
    expect(mapNotification('google', 'DID_RENEW')).toBeNull();
  });

  it('only maps to the six known states', () => {
    for (const table of [APPLE_NOTIFICATION_MAP, GOOGLE_NOTIFICATION_MAP]) {
      for (const state of Object.values(table)) if (state !== null) expect(LIFECYCLE_STATES).toContain(state);
    }
  });
});

describe('row transitions', () => {
  const base: SubscriptionRow = { state: 'active', product_id: 'p.pro', tier: 'pro', auto_renew: true, period_end: future, grace_end: null };
  const event = (patch: Partial<StoreEvent>): StoreEvent => ({ platform: 'apple', eventId: 'e', eventType: 't', eventTime: now, subscriptionRef: 'r', state: null, payloadSha256: 'a'.repeat(64), ...patch });
  const tierOf = (id: string) => (id === 'p.plus' ? 'pro_plus' as const : id === 'p.pro' ? 'pro' as const : undefined);

  it('keeps unspecified fields and clears grace when leaving grace', () => {
    const grace = nextRow(base, event({ state: 'grace', graceEnd: future }), tierOf);
    expect(grace).toMatchObject({ state: 'grace', grace_end: future, period_end: future });
    const back = nextRow(grace, event({ state: 'active', periodEnd: new Date(future.getTime() + 1) }), tierOf);
    expect(back).toMatchObject({ state: 'active', grace_end: null });
  });

  it('turns auto-renew off on cancel, refund and expiry, and changes tier only for a known product', () => {
    expect(nextRow(base, event({ state: 'canceled' }), tierOf).auto_renew).toBe(false);
    expect(nextRow(base, event({ state: 'refunded' }), tierOf).auto_renew).toBe(false);
    expect(nextRow(base, event({ state: 'active', productId: 'p.plus' }), tierOf)).toMatchObject({ tier: 'pro_plus', product_id: 'p.plus' });
    expect(nextRow(base, event({ state: 'active', productId: 'unknown.product' }), tierOf)).toMatchObject({ tier: 'pro', product_id: 'p.pro' });
  });
});

describe('configuration', () => {
  it('reads ENTITLEMENTS_ENABLED strictly and names only the variable', () => {
    expect(entitlementsEnabled({})).toBe(false);
    expect(entitlementsEnabled({ ENTITLEMENTS_ENABLED: 'false' })).toBe(false);
    expect(entitlementsEnabled({ ENTITLEMENTS_ENABLED: 'TRUE' })).toBe(true);
    expect(() => entitlementsEnabled({ ENTITLEMENTS_ENABLED: 'yes' })).toThrow(ConfigurationError);
  });

  it('allows the signed test adapter only when PLANPAL_ENV is explicitly local or test, and never names the secret', () => {
    for (const ok of ['local', 'test', ' LOCAL ']) expect(() => assertTestAdapterAllowed({ PLANPAL_ENV: ok, NODE_ENV: 'test' })).not.toThrow();
    expect(() => assertTestAdapterAllowed({ PLANPAL_ENV: 'local' })).not.toThrow();
    for (const env of [{}, { PLANPAL_ENV: '' }, { PLANPAL_ENV: 'staging' }, { PLANPAL_ENV: 'production' }, { PLANPAL_ENV: 'prod' }, { PLANPAL_ENV: 'drill' }, { PLANPAL_ENV: 'locall' },
      { PLANPAL_ENV: 'local', NODE_ENV: 'production' }, { PLANPAL_ENV: 'test', NODE_ENV: ' Production ' }]) {
      try { assertTestAdapterAllowed({ ...env, STORE_TEST_ADAPTER_SECRET: 'must-not-leak' }); throw new Error('accepted'); }
      catch (error) { expect(error).toBeInstanceOf(ConfigurationError); expect(String((error as Error).message)).toContain('STORE_TEST_ADAPTER_SECRET'); expect(String((error as Error).message)).not.toContain('must-not-leak'); }
    }
  });
  it('parses STORE_PRODUCTS and refuses a bad entry without echoing it', () => {
    const map = readProductMap({ STORE_PRODUCTS: 'apple:planpal.pro.monthly=pro, google:planpal.pro-plus.monthly=pro_plus' });
    expect([...map.entries()]).toEqual([['apple:planpal.pro.monthly', 'pro'], ['google:planpal.pro-plus.monthly', 'pro_plus']]);
    expect(readProductMap({}).size).toBe(0);
    for (const bad of ['apple:x=gold', 'steam:x=pro', 'apple:=pro', 'apple:x', 'apple:has space=pro']) {
      try { readProductMap({ STORE_PRODUCTS: bad }); throw new Error('accepted'); }
      catch (error) { expect(error).toBeInstanceOf(ConfigurationError); expect(String((error as Error).message)).toContain('STORE_PRODUCTS'); expect(String((error as Error).message)).not.toContain(bad); }
    }
  });

  it('lets the paid-feature allow-lists be empty only when entitlements are enabled', () => {
    const base = { OPENAI_API_KEY: 'k', OPENAI_MODEL_ID: 'm', OPENAI_TRANSCRIPTION_MODEL_ID: 'w' };
    expect(() => commandsConfig({ ...base, COMMANDS_ENABLED: 'true' })).toThrow(/COMMANDS_ALLOWED_OWNERS/);
    expect(() => transcriptionConfig({ ...base, TRANSCRIPTION_ENABLED: 'true' })).toThrow(/TRANSCRIPTION_ALLOWED_OWNERS/);
    expect(() => classificationJobsConfig({ CLASSIFICATION_ENABLED: 'true' })).toThrow(/CLASSIFICATION_ALLOWED_OWNERS/);
    const on = { ENTITLEMENTS_ENABLED: 'true' };
    expect(commandsConfig({ ...base, ...on, COMMANDS_ENABLED: 'true' })?.allowedOwners.size).toBe(0);
    expect(transcriptionConfig({ ...base, ...on, TRANSCRIPTION_ENABLED: 'true' })?.allowedOwners.size).toBe(0);
    expect(classificationJobsConfig({ ...on, CLASSIFICATION_ENABLED: 'true' })).toMatchObject({ paidEntitlements: true });
    expect(classificationJobsConfig({ CLASSIFICATION_ENABLED: 'true', CLASSIFICATION_ALLOWED_OWNERS: owner })).toMatchObject({ paidEntitlements: false });
    expect(() => commandsConfig({ ...base, ...on, COMMANDS_ENABLED: 'true', COMMANDS_ALLOWED_OWNERS: 'not-a-uuid' })).toThrow(/COMMANDS_ALLOWED_OWNERS/);
  });
});

describe('paid-feature gate hook', () => {
  it('allows an allow-listed owner, or a subscription that grants the capability, and nobody else', async () => {
    const calls: string[] = [];
    const gate = { async allows(id: string, capability: string) { calls.push(`${id}:${capability}`); return id === owner; } };
    expect(await mayUsePaidFeature(new Set(['x']), undefined, 'x', 'ai')).toBe(true);
    expect(await mayUsePaidFeature(new Set(), undefined, owner, 'ai')).toBe(false);
    expect(await mayUsePaidFeature(new Set(), gate, owner.toUpperCase(), 'voice')).toBe(true);
    expect(await mayUsePaidFeature(new Set(), gate, 'someone-else', 'voice')).toBe(false);
    expect(await mayUsePaidFeature(new Set(['listed']), gate, 'listed', 'ai')).toBe(true);
    expect(calls).toEqual([`${owner}:voice`, 'someone-else:voice']);
  });
});

describe('signed test adapter', () => {
  const secret = 'unit-test-secret';
  const adapter = new TestStoreAdapter('apple', secret);
  const claims = { ref: 'r1', product: 'p', state: 'active' as const, observedAt: '2026-12-18T12:00:00Z', periodEnd: '2027-01-18T12:00:00Z', binding: owner };

  it('accepts its own signature and nothing else', async () => {
    expect(await adapter.verifyProof(signTestProof(secret, claims))).toMatchObject({ subscriptionRef: 'r1', bindingToken: owner, state: 'active' });
    expect(await adapter.verifyProof(signTestProof('other-secret', claims))).toBeNull();
    const [body, signature] = signTestProof(secret, claims).split('.');
    expect(await adapter.verifyProof(`${body}.${signature!.slice(0, -1)}0`)).toBeNull();
    expect(await adapter.verifyProof(`${body}`)).toBeNull();
    expect(await adapter.verifyProof(signTestProof(secret, { ...claims, state: 'platinum' as never }))).toBeNull();
    expect(await adapter.verifyProof(signTestProof(secret, { ...claims, observedAt: 'yesterday' }))).toBeNull();
  });

  it('authenticates notifications over the exact raw bytes', async () => {
    const signed = signTestNotification(secret, { id: 'n1', type: 'DID_RENEW', time: '2026-12-18T12:00:00Z', ref: 'r1' });
    expect(await adapter.verifyNotification(signed.rawBody, signed.headers)).toMatchObject({ eventId: 'n1', state: 'active', subscriptionRef: 'r1' });
    expect(await adapter.verifyNotification(`${signed.rawBody} `, signed.headers)).toBeNull();
    expect(await adapter.verifyNotification(signed.rawBody, {})).toBeNull();
    expect(await adapter.verifyNotification(signed.rawBody, { [TEST_SIGNATURE_HEADER]: 'g'.repeat(64) })).toBeNull();
    expect(() => new TestStoreAdapter('apple', '')).toThrow();
  });
});

describe('free core independence', () => {
  const root = path.resolve(import.meta.dirname, '../../apps/api/src/modules');
  const files = (dir: string): string[] => readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.ts')).map((name) => path.join(root, dir, name));

  it('keeps tasks, schedule, availability, plans, profiles and sync code free of any entitlement import', () => {
    for (const file of files('domain')) {
      const source = readFileSync(file, 'utf8');
      expect(source, path.basename(file)).not.toMatch(/entitlement|store_subscriptions|ownerHasCapability/i);
    }
  });

  it('puts the capability checks only in the paid gates', () => {
    const users = ['commands', 'transcription', 'jobs', 'consent', 'account', 'identity', 'usage'].flatMap((dir) => files(dir))
      .filter((file) => /entitlements\/(gate|service)\.js/.test(readFileSync(file, 'utf8'))).map((file) => path.relative(root, file).replaceAll('\\', '/')).sort();
    expect(users).toEqual(['commands/route.ts', 'jobs/admission.ts', 'transcription/route.ts']);
  });
});
