/**
 * DC-059: the referral formula and the code alphabet.
 *
 * The same formula lives in SQL (`referral_discount_percent`) because the ledger is written there; a test keeps the two,
 * and `config/store-offer-plan.v1.json` (DC-055), equal. Qualified friends: 0 -> 0%, 1 -> 10%, then +2 points for each
 * further friend, capped at 30% (11 friends). The discount lasts one billing period and applies to the referrer on the
 * monthly Pro and Pro Plus products only; stacking and annual plans are NOT approved (DC-055).
 */
export const REFERRAL_CAP_PERCENT = 30;
export const REFERRAL_FIRST_PERCENT = 10;
export const REFERRAL_STEP_PERCENT = 2;
/** Proposed qualification window (DC-055, pending owner confirmation). Keep equal to `referral_vest_interval()`. */
export const REFERRAL_VEST_DAYS = 14;

/** Discount for a referrer with `qualified` currently credited friends. */
export function referralDiscountPercent(qualified: number): number {
  if (!Number.isSafeInteger(qualified) || qualified < 0) throw new RangeError('qualified must be a non-negative integer');
  return qualified < 1 ? 0 : Math.min(REFERRAL_CAP_PERCENT, REFERRAL_FIRST_PERCENT + REFERRAL_STEP_PERCENT * (qualified - 1));
}

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0 O 1 I L
export const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{10}$/;

/** Normalizes what a person typed: trims, upper-cases, drops spaces and dashes. Null if it cannot be a code. */
export function normalizeReferralCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  return CODE_PATTERN.test(code) ? code : null;
}
