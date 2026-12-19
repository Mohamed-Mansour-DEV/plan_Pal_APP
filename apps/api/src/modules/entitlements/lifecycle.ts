/**
 * DC-056: the explicit subscription lifecycle and what it grants.
 *
 * Seven stored states. The state alone never grants access: access also needs an end time in the future
 * (`period_end`, or `grace_end` while in grace), judged by the database clock. So a subscription whose
 * "expired" notification never arrives still ends on time, and the account falls back to Free.
 *
 *   pending   purchase started but not paid or approved yet             no access
 *   active    paid, renewing                                            access until period_end
 *   grace     renewal payment failed, store grants a grace period       access until grace_end
 *   canceled  auto-renew turned off, paid period still running          access until period_end
 *   refunded  store refunded or revoked the purchase                    no access, at once
 *   on_hold   store billing hold or pause (Google ON_HOLD, PAUSED)       no access; reconciled, so a lost
 *                                                                         recovery notice still restores access
 *   expired   period over, or never paid                                no access
 *
 * "Restore" is not a state. It is an action: the app sends proof again and the server re-reads the store.
 * Free is the absence of access, not a stored state. Basic tasks, sync and deterministic planning do not
 * look at any of this.
 */
export type Platform = 'apple' | 'google';
export type Lifecycle = 'pending' | 'active' | 'grace' | 'canceled' | 'refunded' | 'on_hold' | 'expired';
export type Tier = 'pro' | 'pro_plus';
export type Capability = 'ai' | 'voice' | 'ad_free';

export const PLATFORMS: readonly Platform[] = ['apple', 'google'];
export const LIFECYCLE_STATES: readonly Lifecycle[] = ['pending', 'active', 'grace', 'canceled', 'refunded', 'on_hold', 'expired'];
export const CAPABILITIES: readonly Capability[] = ['ai', 'voice', 'ad_free'];

/**
 * What each paid tier unlocks. Both tiers unlock the same three capabilities; they differ only in the
 * quotas of DC-048/DC-065. Free unlocks none of them, and the free core needs no capability at all.
 */
export const TIER_CAPABILITIES: Readonly<Record<Tier, readonly Capability[]>> = Object.freeze({
  pro: Object.freeze(['ai', 'voice', 'ad_free'] as Capability[]),
  pro_plus: Object.freeze(['ai', 'voice', 'ad_free'] as Capability[]),
});
export const tiersWith = (capability: Capability): Tier[] =>
  (Object.keys(TIER_CAPABILITIES) as Tier[]).filter((tier) => TIER_CAPABILITIES[tier].includes(capability));

/** What one subscription row grants at `now`. Fails closed: a missing end time grants nothing. */
export function grantsAccess(row: { state: Lifecycle; period_end: Date | null; grace_end: Date | null }, now: Date): boolean {
  if (row.state === 'active' || row.state === 'canceled') return row.period_end !== null && row.period_end.getTime() > now.getTime();
  if (row.state === 'grace') return row.grace_end !== null && row.grace_end.getTime() > now.getTime();
  return false;
}

/** The state as the user should see it: a running state whose end has passed reads as expired. */
export function effectiveState(row: { state: Lifecycle; period_end: Date | null; grace_end: Date | null }, now: Date): Lifecycle {
  if ((row.state === 'active' || row.state === 'canceled' || row.state === 'grace') && !grantsAccess(row, now)) return 'expired';
  // on_hold is internal: the client contract has no such value, and the user has no access either way.
  if (row.state === 'on_hold') return 'expired';
  return row.state;
}

/**
 * Apple App Store Server Notifications V2, `notificationType[:subtype]` to lifecycle state.
 * `null` means the notification does not change the lifecycle (it is stored and ignored). An unknown
 * type is also `null`: an unrecognised message can never grant access.
 */
export const APPLE_NOTIFICATION_MAP: Readonly<Record<string, Lifecycle | null>> = Object.freeze({
  'SUBSCRIBED': 'active', // INITIAL_BUY and RESUBSCRIBE
  'DID_RENEW': 'active',
  'OFFER_REDEEMED': 'active',
  'DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_DISABLED': 'canceled',
  'DID_CHANGE_RENEWAL_STATUS:AUTO_RENEW_ENABLED': 'active',
  'DID_FAIL_TO_RENEW:GRACE_PERIOD': 'grace',
  'DID_FAIL_TO_RENEW': 'on_hold', // billing retry without a grace period: no access, but Apple may still recover it
  'GRACE_PERIOD_EXPIRED': 'expired',
  'EXPIRED': 'expired',
  'REFUND': 'refunded',
  'REVOKE': 'refunded', // family sharing revoked
  'DID_CHANGE_RENEWAL_PREF': null,
  'PRICE_INCREASE': null,
  'RENEWAL_EXTENDED': null,
  'RENEWAL_EXTENSION': null,
  'REFUND_DECLINED': null,
  'REFUND_REVERSED': 'active', // the refund was undone; the event also carries the period
  'CONSUMPTION_REQUEST': null,
  'TEST': null,
});

/** Google Play real-time developer notifications, subscription notification type name to lifecycle state. */
export const GOOGLE_NOTIFICATION_MAP: Readonly<Record<string, Lifecycle | null>> = Object.freeze({
  'SUBSCRIPTION_PURCHASED': 'active',
  'SUBSCRIPTION_RENEWED': 'active',
  'SUBSCRIPTION_RECOVERED': 'active',
  'SUBSCRIPTION_RESTARTED': 'active',
  'SUBSCRIPTION_DEFERRED': 'active', // the billing date moved; the event carries the new period
  'SUBSCRIPTION_CANCELED': 'canceled',
  'SUBSCRIPTION_IN_GRACE_PERIOD': 'grace',
  'SUBSCRIPTION_ON_HOLD': 'on_hold', // account hold: no access now, store may recover it; reconcile keeps checking
  'SUBSCRIPTION_PAUSED': 'on_hold',
  'SUBSCRIPTION_EXPIRED': 'expired',
  'SUBSCRIPTION_REVOKED': 'refunded',
  'SUBSCRIPTION_PENDING_PURCHASE_CANCELED': 'expired',
  'SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED': null,
  'SUBSCRIPTION_PRICE_CHANGE_CONFIRMED': null,
  'SUBSCRIPTION_PRICE_STEP_UP_CONSENT_UPDATED': null,
  'SUBSCRIPTION_ITEMS_CHANGED': null,
  'TEST_NOTIFICATION': null,
});

/** Maps a platform-native notification label to a lifecycle state, or null for "no change". Pure. */
export function mapNotification(platform: Platform, eventType: string): Lifecycle | null {
  const table = platform === 'apple' ? APPLE_NOTIFICATION_MAP : GOOGLE_NOTIFICATION_MAP;
  if (Object.hasOwn(table, eventType)) return table[eventType] ?? null;
  // Apple: an unlisted subtype falls back to the bare type only when the bare type is listed, e.g. DID_RENEW:BILLING_RECOVERY.
  const bare = eventType.split(':')[0]!;
  return bare !== eventType && Object.hasOwn(table, bare) ? table[bare] ?? null : null;
}

/** One normalised observation of a subscription, from a signed notification, a verified proof or a reconciliation read. */
export type StoreEvent = Readonly<{
  platform: Platform;
  /** Store-unique id used for deduplication. */
  eventId: string;
  /** Platform-native label, for example `DID_RENEW`, `SUBSCRIPTION_CANCELED`, `proof`, `reconcile`. */
  eventType: string;
  /** The store's own time for the observation: the ordering key. Never the server's receive time. */
  eventTime: Date;
  subscriptionRef: string;
  state: Lifecycle | null;
  productId?: string | undefined;
  autoRenew?: boolean | undefined;
  periodEnd?: Date | null | undefined;
  graceEnd?: Date | null | undefined;
  /** DC-060: set only when the store says this event redeemed one of our referral offers. `id` is the reservation id the app handed to the store. */
  redemption?: Readonly<{ id: string; offerRef: string }> | undefined;
  payloadSha256: string;
}>;

export type SubscriptionRow = {
  state: Lifecycle; product_id: string; tier: Tier; auto_renew: boolean; period_end: Date | null; grace_end: Date | null;
};

/** The row after one newer observation. Unspecified fields keep their value; leaving grace clears the grace end. */
export function nextRow(row: SubscriptionRow, event: StoreEvent, tierOf: (productId: string) => Tier | undefined): SubscriptionRow {
  const state = event.state ?? row.state;
  const tier = (event.productId ? tierOf(event.productId) : undefined) ?? row.tier;
  const product_id = event.productId && tierOf(event.productId) ? event.productId : row.product_id;
  return {
    state, tier, product_id,
    auto_renew: event.autoRenew ?? (state === 'canceled' || state === 'refunded' || state === 'expired' ? false : row.auto_renew),
    period_end: event.periodEnd === undefined ? row.period_end : event.periodEnd,
    grace_end: state === 'grace' ? (event.graceEnd === undefined ? row.grace_end : event.graceEnd) : null,
  };
}
