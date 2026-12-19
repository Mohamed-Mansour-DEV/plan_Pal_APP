/**
 * DC-056: the boundary to the app stores.
 *
 * Everything that talks to Apple or Google, or checks a store signature, sits behind `StoreAdapter`. The
 * service never sees a certificate, key or raw store payload; it sees normalised, already authenticated
 * observations. A forged or unsigned input must make the adapter return `null`; a store that cannot be
 * reached must make it throw `StoreUnavailableError`, so the caller answers 503 and the store retries.
 *
 * Real Apple (App Store Server API and signed JWS notifications) and Google (Play Developer API and
 * Pub/Sub push) adapters need owner store credentials and sandbox accounts that were not available when this was
 * built. See docs/evidence/dc056/handoff.md. Only the test adapter in `test-adapter.ts` exists.
 */
import type { Lifecycle, Platform, StoreEvent } from './lifecycle.js';

export class StoreUnavailableError extends Error {
  constructor(message = 'Store verification is unavailable.') { super(message); this.name = 'StoreUnavailableError'; }
}

/** A verified read of one subscription: what the store itself says right now. */
export type StoreSnapshot = Readonly<{
  platform: Platform;
  /** Store-stable id of the subscription (Apple originalTransactionId; for Google, the id of the purchase lineage). */
  subscriptionRef: string;
  productId: string;
  state: Lifecycle;
  autoRenew: boolean;
  periodEnd: Date | null;
  graceEnd: Date | null;
  /** The store's own time for this reading. Orders it against notifications. */
  observedAt: Date;
  /** The account-binding token the app gave the store at purchase time. null: the purchase carries none. */
  bindingToken: string | null;
  /** Stable id of this reading (for example the transaction id plus the signed time), used for deduplication. */
  proofId: string;
  /** SHA-256 of the signed proof, hex. The proof itself is never stored. */
  proofSha256: string;
}>;

export interface StoreAdapter {
  readonly platform: Platform;
  /** Verifies a receipt or purchase token from the app. null when it is forged, malformed or not ours. */
  verifyProof(token: string): Promise<StoreSnapshot | null>;
  /** Authenticates a store notification (signature, certificate chain or push credential) and normalises it. null when it fails authentication. */
  verifyNotification(rawBody: string, headers: Readonly<Record<string, string | undefined>>): Promise<StoreEvent | null>;
  /** Reads the store's current state of one subscription, for reconciliation. null when the store does not know it. */
  fetchSubscription(subscriptionRef: string): Promise<StoreSnapshot | null>;
}

/** Turns a verified snapshot into the same event shape a notification has. */
export function snapshotEvent(snapshot: StoreSnapshot, eventType: 'proof' | 'reconcile'): StoreEvent {
  return {
    platform: snapshot.platform, eventId: `${eventType}:${snapshot.proofId}`.slice(0, 200), eventType, eventTime: snapshot.observedAt,
    subscriptionRef: snapshot.subscriptionRef, state: snapshot.state, productId: snapshot.productId,
    autoRenew: snapshot.autoRenew, periodEnd: snapshot.periodEnd, graceEnd: snapshot.graceEnd, payloadSha256: snapshot.proofSha256,
  };
}
