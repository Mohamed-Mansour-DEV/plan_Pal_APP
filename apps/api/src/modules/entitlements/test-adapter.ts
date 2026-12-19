/**
 * DC-056 TEST DOUBLE. Not a store integration.
 *
 * Stands in for Apple and Google so every server rule can be tested without a network or a store account.
 * Proofs and notifications are JSON signed with HMAC-SHA256 under a shared secret; `fetchSubscription` reads
 * an in-memory table that a test fills. It proves the server's behavior when an adapter answers as specified.
 * It proves nothing about Apple's or Google's real formats, certificates or sandbox. The server refuses to
 * start it in production (server.ts), and nothing here holds a store credential.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { StoreAdapter, StoreSnapshot } from './adapter.js';
import { StoreUnavailableError } from './adapter.js';
import { LIFECYCLE_STATES, mapNotification, type Lifecycle, type Platform, type StoreEvent } from './lifecycle.js';

export const TEST_SIGNATURE_HEADER = 'x-test-signature';

export type TestProofClaims = {
  ref: string; product: string; state: Lifecycle; autoRenew?: boolean; periodEnd?: string | null; graceEnd?: string | null;
  observedAt: string; binding?: string | null; proofId?: string;
};
export type TestNotificationClaims = {
  id: string; type: string; time: string; ref: string; product?: string; autoRenew?: boolean; periodEnd?: string | null; graceEnd?: string | null;
  redemption?: { id: string; offer: string };
};

const sign = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest('hex');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const sameSignature = (a: string, b: string) => a.length === b.length && /^[0-9a-f]+$/.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const date = (value: unknown, nullable = true): Date | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return nullable ? null : undefined;
  if (typeof value !== 'string') throw new Error('bad date');
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error('bad date');
  return parsed;
};

export function signTestProof(secret: string, claims: TestProofClaims): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${sign(secret, body)}`;
}
export function signTestNotification(secret: string, claims: TestNotificationClaims) {
  const rawBody = JSON.stringify(claims);
  return { rawBody, headers: { [TEST_SIGNATURE_HEADER]: sign(secret, rawBody) } };
}

export class TestStoreAdapter implements StoreAdapter {
  /** What `fetchSubscription` answers, by subscription ref. A test sets it to model "the store's current truth". */
  readonly store = new Map<string, StoreSnapshot>();
  /** Set to make every call throw StoreUnavailableError, as an unreachable store would. */
  down = false;
  constructor(readonly platform: Platform, private readonly secret: string) {
    if (!secret) throw new Error('A signing secret is required.');
  }

  async verifyProof(token: string): Promise<StoreSnapshot | null> {
    if (this.down) throw new StoreUnavailableError();
    const [body, signature, extra] = token.split('.');
    if (!body || !signature || extra !== undefined || !sameSignature(signature, sign(this.secret, body))) return null;
    try {
      const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TestProofClaims;
      if (!LIFECYCLE_STATES.includes(claims.state)) return null;
      const observedAt = date(claims.observedAt, false);
      if (!observedAt) return null;
      return {
        platform: this.platform, subscriptionRef: claims.ref, productId: claims.product, state: claims.state,
        autoRenew: claims.autoRenew ?? false, periodEnd: date(claims.periodEnd) ?? null, graceEnd: date(claims.graceEnd) ?? null,
        observedAt, bindingToken: claims.binding ?? null, proofId: claims.proofId ?? `${claims.ref}:${observedAt.getTime()}`,
        proofSha256: sha256(token),
      };
    } catch { return null; }
  }

  async verifyNotification(rawBody: string, headers: Readonly<Record<string, string | undefined>>): Promise<StoreEvent | null> {
    if (this.down) throw new StoreUnavailableError();
    const signature = headers[TEST_SIGNATURE_HEADER];
    if (!signature || !sameSignature(signature, sign(this.secret, rawBody))) return null;
    try {
      const claims = JSON.parse(rawBody) as TestNotificationClaims;
      const eventTime = date(claims.time, false);
      if (!eventTime || typeof claims.id !== 'string' || typeof claims.type !== 'string' || typeof claims.ref !== 'string') return null;
      return {
        platform: this.platform, eventId: claims.id, eventType: claims.type, eventTime, subscriptionRef: claims.ref,
        state: mapNotification(this.platform, claims.type), productId: claims.product, autoRenew: claims.autoRenew,
        periodEnd: date(claims.periodEnd), graceEnd: date(claims.graceEnd), payloadSha256: sha256(rawBody),
        ...(claims.redemption ? { redemption: { id: String(claims.redemption.id), offerRef: String(claims.redemption.offer) } } : {}),
      };
    } catch { return null; }
  }

  async fetchSubscription(subscriptionRef: string): Promise<StoreSnapshot | null> {
    if (this.down) throw new StoreUnavailableError();
    return this.store.get(subscriptionRef) ?? null;
  }
}
