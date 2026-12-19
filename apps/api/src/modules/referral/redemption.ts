/**
 * DC-060: redeeming an earned referral reward through a store offer, as a thin typed layer over the SQL functions
 * of migration 012.
 *
 * The rules live in PostgreSQL (one transaction per call, row locks, a partial unique index), so any number of API
 * replicas, devices and workers share one reservation ledger. This class maps database answers to typed results.
 *
 * What it never does: change an invoice, a price or a charge. The store prices and bills the offer; this module only
 * decides whether the offer may be shown, remembers the exact terms that were shown, and settles the reservation from a
 * store-verified confirmation.
 *
 * NOT wired to a public route. `confirm` / `reconcile` are INTERNAL: the only caller of `confirm` is DC-056's entitlement service,
 * through `confirmRedemptionFromStoreEvent` (its `onOfferRedeemed` hook), after the store adapter authenticated the event. The subscriber
 * state and the account binding come from DC-056's rows (`reserveForAccount`), never from the client. No real Apple or Google call exists here.
 */
import type { DatabaseDependency } from '../../database.js';
import type { StoreEvent } from '../entitlements/lifecycle.js';
import { DomainError, ENSURE_PROFILE, type Client } from '../domain/http.js';

export type Platform = 'apple' | 'google';
export type ReferralProduct = 'pro_monthly' | 'pro_plus_monthly';
export type SubscriberState = 'new_or_free' | 'active' | 'grace_or_billing_retry' | 'expired';
export type RedemptionState = 'reserved' | 'consumed' | 'failed' | 'released';

export type ReserveOutcome = 'reserved' | 'replayed' | 'in_progress' | 'already_redeemed' | 'key_reused';
type ReserveRefusal = 'not_eligible' | 'invalid_product' | 'campaign_blocked' | 'offer_unsupported' | 'subscriber_state_not_eligible';
export type ConfirmOutcome = 'consumed' | 'duplicate' | 'already_consumed' | 'offer_mismatch' | 'late_redemption_conflict' | 'not_found';
export type FailOutcome = 'failed' | 'duplicate' | 'already_consumed' | 'not_found';
export type ReconcileOutcome = 'consumed' | 'released' | 'too_early' | 'not_failed' | 'duplicate' | 'already_consumed' | 'late_redemption_conflict' | 'not_found';
export type FailureReason = 'store_declined' | 'user_cancelled' | 'store_error';

/** What the person is shown. Every number comes from the verified store offer that was stored with the reservation. */
export type OfferTerms = Readonly<{
  /** The discount the person earned. */
  earnedPercent: number;
  /** What the store really takes off, as a whole percent. Show this one, never the earned one, when they differ. */
  effectivePercent: number;
  regularPriceMinor: number;
  offerPriceMinor: number;
  currency: string;
  /** ISO 8601 duration of the offer price. Always one billing period (P1M). */
  duration: string;
}>;

export type Redemption = Readonly<{
  id: string;
  state: RedemptionState;
  platform: Platform;
  productKey: ReferralProduct;
  territory: string;
  mechanism: 'apple_promotional_offer' | 'google_play_offer';
  storeProductId: string;
  offerRef: string;
  terms: OfferTerms;
  expiresAt: Date;
  standingDropped: boolean;
}>;

/** What the app needs to start the store purchase. `authorization` is null when the mechanism needs no server signature. */
export type OfferAuthorization = Readonly<{ keyId: string; signature: string; issuedAt: Date }>;
export type StoreOffer = Readonly<{ outcome: ReserveOutcome; redemption: Redemption; authorization: OfferAuthorization | null }>;

export type SignInput = Readonly<{
  platform: Platform;
  mechanism: Redemption['mechanism'];
  storeProductId: string;
  offerRef: string;
  /** The reservation id. Apple: the offer nonce. Google: the purchase's account identifier. */
  nonce: string;
  /** The store account binding the app gave the store (DC-056). Never the user's email or name. */
  accountBinding: string;
  issuedAt: Date;
  expiresAt: Date;
}>;

/**
 * The only place a private key is used. The production signer needs the owner's store key from a secret store and does
 * not exist in this repository. `null` means "this mechanism needs no signature".
 */
export interface OfferSigner {
  sign(input: SignInput): Promise<OfferAuthorization | null>;
}

export type StoreObservation = Readonly<{ redeemed: boolean; observedAt: Date; proofId: string; subscriptionRef?: string }>;

/**
 * A verified read of the store's own record of one offer redemption (for example the subscription's transaction history).
 * Returns null when the store does not know or cannot answer: the caller then changes nothing and tries later.
 */
export interface RedemptionLookup {
  observe(redemption: Redemption & { ownerId: string }): Promise<StoreObservation | null>;
}

const REFUSALS: Readonly<Record<ReserveRefusal, DomainError>> = {
  not_eligible: new DomainError(409, 'VERSION_CONFLICT', 'There is no referral reward to redeem.'),
  invalid_product: new DomainError(422, 'VALIDATION_ERROR', 'Referral rewards apply to the monthly Pro and Pro Plus plans only.'),
  campaign_blocked: new DomainError(409, 'VERSION_CONFLICT', 'Referral rewards are not available in this store yet.'),
  offer_unsupported: new DomainError(409, 'VERSION_CONFLICT', 'The store offer for this reward is not available yet.'),
  subscriber_state_not_eligible: new DomainError(409, 'VERSION_CONFLICT', 'This reward cannot be applied to the current subscription state.'),
};

type Row = {
  id: string; owner_id: string; state: RedemptionState; platform: Platform; product_key: ReferralProduct; territory: string;
  mechanism: Redemption['mechanism']; store_product_id: string; offer_ref: string; target_percent: number; effective_percent: number;
  regular_price_minor: number; offer_price_minor: number; currency: string; duration_iso: string; expires_at: Date; standing_dropped: boolean;
};
const SELECT = 'SELECT id, owner_id, state, platform, product_key, territory, mechanism, store_product_id, offer_ref, target_percent, effective_percent, regular_price_minor, offer_price_minor, currency, duration_iso, expires_at, standing_dropped FROM referral_redemptions';

function toRedemption(row: Row): Redemption & { ownerId: string } {
  return {
    id: row.id, ownerId: row.owner_id, state: row.state, platform: row.platform, productKey: row.product_key, territory: row.territory,
    mechanism: row.mechanism, storeProductId: row.store_product_id, offerRef: row.offer_ref, expiresAt: row.expires_at, standingDropped: row.standing_dropped,
    terms: {
      earnedPercent: row.target_percent, effectivePercent: row.effective_percent, regularPriceMinor: row.regular_price_minor,
      offerPriceMinor: row.offer_price_minor, currency: row.currency, duration: row.duration_iso,
    },
  };
}

/**
 * The subscriber state the stores' eligibility rules speak about, from the VERIFIED entitlement rows of DC-056 and the database clock.
 * Never from the client. active: access right now. grace_or_billing_retry: store grace or hold. expired: had a subscription that no longer gives access.
 * new_or_free: none, or a purchase that has not been paid yet.
 */
export async function subscriberStateFor(client: Client, owner: string): Promise<SubscriberState> {
  const { rows } = await client.query<{ state: string; granting: boolean }>(`
    SELECT state, ((state IN ('active','canceled') AND period_end > now()) OR (state = 'grace' AND grace_end > now())) AS granting
    FROM store_subscriptions WHERE owner_id = $1`, [owner]);
  if (rows.some(row => row.granting && row.state !== 'grace')) return 'active';
  if (rows.some(row => row.granting || row.state === 'on_hold')) return 'grace_or_billing_retry';
  if (rows.some(row => row.state !== 'pending')) return 'expired';
  return 'new_or_free';
}

/**
 * The hook DC-056's EntitlementService calls inside its event transaction (`onOfferRedeemed`). The store event was already authenticated by
 * the adapter, and the owner comes from the subscription row, so a client request can never reach the confirmation.
 */
export async function confirmRedemptionFromStoreEvent(client: Client, owner: string, event: StoreEvent): Promise<void> {
  if (!event.redemption) return;
  // The reservation id comes from the store's own record of the purchase (on Google it is the account identifier the app chose), so it is
  // only a uuid candidate. It must be a real uuid: a value that merely looks like one would fail the uuid cast, abort this transaction and
  // keep the subscription's lifecycle event from being applied.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.redemption.id)) return;
  await client.query('SELECT referral_redeem_confirm($1, $2, $3, $4, $5)', [event.redemption.id, owner, `${event.platform}:${event.eventId}`, event.redemption.offerRef, event.subscriptionRef]);
}

export class ReferralRedemption {
  constructor(private readonly database: DatabaseDependency, private readonly signer: OfferSigner | null = null, private readonly clock: () => Date = () => new Date()) {}

  #tx<T>(run: (client: Client) => Promise<T>) {
    if (!this.database.transaction) throw new DomainError(503, 'PROVIDER_UNAVAILABLE', 'Data service is unavailable.');
    return this.database.transaction(run);
  }

  /** `open` when the platform has a verified offer for every tier of both monthly plans in this territory. */
  async campaignStatus(platform: Platform, territory: string): Promise<'open' | 'blocked'> {
    return this.#tx(async client => (await client.query<{ s: 'open' | 'blocked' }>('SELECT referral_campaign_status($1, $2) AS s', [platform, territory])).rows[0]!.s);
  }

  /**
   * Reserves the reward for one store offer and returns the exact terms to show. Refusals are DomainErrors.
   * Calling it again with the same `idempotencyKey` returns the same reservation; a second device with a different key
   * gets the reservation that already exists (`in_progress`) instead of a second one.
   * `subscriberState` must come from the verified store state (DC-056), never from the client.
   */
  async reserve(owner: string, input: { idempotencyKey: string; platform: Platform; productKey: string; territory: string; subscriberState: SubscriberState | null; accountBinding: string; ttlSeconds?: number }, at?: Date): Promise<StoreOffer> {
    const ttl = input.ttlSeconds ?? 3600;
    if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86_400) throw new DomainError(422, 'VALIDATION_ERROR', 'Invalid request.');
    const result = await this.#tx(async client => {
      const { rows } = await client.query<{ out_outcome: string; out_id: string | null }>(
        "SELECT * FROM referral_redeem_reserve($1, $2, $3, $4, $5, $6, make_interval(secs => $7), COALESCE($8::timestamptz, now()))",
        [owner, input.idempotencyKey, input.platform, input.productKey, input.territory, input.subscriberState, ttl, at ?? null]);
      const row = rows[0]!;
      const refusal = REFUSALS[row.out_outcome as ReserveRefusal];
      if (refusal) throw refusal;
      const found = await client.query<Row>(`${SELECT} WHERE id = $1`, [row.out_id]);
      return { outcome: row.out_outcome as ReserveOutcome, redemption: toRedemption(found.rows[0]!) };
    });
    if (result.outcome === 'key_reused') throw new DomainError(409, 'VERSION_CONFLICT', 'This request id was already used for a different request.');
    // A signature is made only for a reservation that is still open, and only after the database committed it.
    const now = at ?? this.clock();
    const open = result.redemption.state === 'reserved' && result.redemption.expiresAt.getTime() > now.getTime();
    let authorization: OfferAuthorization | null = null;
    if (open && this.signer) {
      authorization = await this.signer.sign({
        platform: result.redemption.platform, mechanism: result.redemption.mechanism, storeProductId: result.redemption.storeProductId,
        offerRef: result.redemption.offerRef, nonce: result.redemption.id, accountBinding: input.accountBinding, issuedAt: now, expiresAt: result.redemption.expiresAt,
      });
    }
    if (open && result.redemption.mechanism === 'apple_promotional_offer' && !authorization) {
      throw new DomainError(503, 'PROVIDER_UNAVAILABLE', 'The store offer cannot be signed right now.');
    }
    return { ...result, authorization };
  }

  /**
   * `reserve` for a signed-in account, taking the two inputs that must never come from the client from DC-056 itself: the subscriber state
   * (from the verified entitlement rows) and the account binding token the app gave the store.
   */
  async reserveForAccount(owner: string, input: { idempotencyKey: string; platform: Platform; productKey: string; territory: string; ttlSeconds?: number }, at?: Date): Promise<StoreOffer> {
    const { state, binding } = await this.#tx(async client => {
      await client.query(ENSURE_PROFILE, [owner]); // an account that never saved anything has no profile row yet (the binding needs one)
      await client.query('INSERT INTO store_account_bindings(owner_id) VALUES ($1) ON CONFLICT DO NOTHING', [owner]);
      const token = (await client.query<{ binding_token: string }>('SELECT binding_token FROM store_account_bindings WHERE owner_id = $1', [owner])).rows[0]?.binding_token;
      return { state: await subscriberStateFor(client, owner), binding: token ?? '' };
    });
    return this.reserve(owner, { ...input, subscriberState: state, accountBinding: binding }, at);
  }

  async get(owner: string, id: string): Promise<Redemption | null> {
    return this.#tx(async client => {
      const { rows } = await client.query<Row>(`${SELECT} WHERE id = $1 AND owner_id = $2`, [id, owner]);
      return rows[0] ? toRedemption(rows[0]) : null;
    });
  }

  /** INTERNAL (DC-056): a store-verified confirmation that this reservation's offer was redeemed. */
  async confirm(owner: string, id: string, input: { storeEventId: string; offerRef: string; subscriptionRef?: string | null }, at?: Date): Promise<ConfirmOutcome> {
    return this.#tx(async client => (await client.query<{ r: ConfirmOutcome }>('SELECT referral_redeem_confirm($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now())) AS r',
      [id, owner, input.storeEventId, input.offerRef, input.subscriptionRef ?? null, at ?? null])).rows[0]!.r);
  }

  /** The purchase failed on the device or in the store. This does NOT free the reward; only `reconcile` does. */
  async fail(owner: string, id: string, reason: FailureReason, at?: Date): Promise<FailOutcome> {
    return this.#tx(async client => (await client.query<{ r: FailOutcome }>('SELECT referral_redeem_fail($1, $2, $3, COALESCE($4::timestamptz, now())) AS r', [id, owner, reason, at ?? null])).rows[0]!.r);
  }

  /** Moves reservations nobody completed to `failed`. Run on a schedule. */
  async expireDue(at?: Date, limit = 100): Promise<number> {
    return this.#tx(async client => (await client.query<{ r: number }>('SELECT referral_redeem_expire_due(COALESCE($1::timestamptz, now()), $2) AS r', [at ?? null, limit])).rows[0]!.r);
  }

  /** Applies one verified store observation to one reservation. INTERNAL. */
  async reconcile(owner: string, id: string, observation: StoreObservation, at?: Date): Promise<ReconcileOutcome> {
    return this.#tx(async client => (await client.query<{ r: ReconcileOutcome }>('SELECT referral_redeem_reconcile($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now())) AS r',
      [id, owner, observation.redeemed ? 'redeemed' : 'not_redeemed', observation.observedAt, observation.proofId, observation.subscriptionRef ?? null, at ?? null])).rows[0]!.r);
  }

  /**
   * The failure reconciliation job: for every failed or expired reservation, asks the store what happened and applies the
   * answer. A store that cannot answer changes nothing. Returns the outcomes by kind.
   */
  async reconcileDue(lookup: RedemptionLookup, options: { limit?: number; at?: Date } = {}): Promise<Record<string, number>> {
    const at = options.at ?? this.clock();
    await this.expireDue(at, options.limit ?? 100);
    const due = await this.#tx(async client => (await client.query<Row>(`${SELECT} WHERE state = 'failed' AND expires_at <= $1 ORDER BY expires_at LIMIT $2`, [at, options.limit ?? 100])).rows);
    const counts: Record<string, number> = {};
    for (const row of due) {
      const redemption = toRedemption(row);
      const observation = await lookup.observe(redemption).catch(() => null);
      if (!observation) { counts.unanswered = (counts.unanswered ?? 0) + 1; continue; }
      const outcome = await this.reconcile(redemption.ownerId, redemption.id, observation, at);
      counts[outcome] = (counts[outcome] ?? 0) + 1;
    }
    return counts;
  }
}
