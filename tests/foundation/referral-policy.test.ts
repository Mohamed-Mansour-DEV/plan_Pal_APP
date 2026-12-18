import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CODE_ALPHABET, CODE_PATTERN, REFERRAL_CAP_PERCENT, REFERRAL_VEST_DAYS, normalizeReferralCode, referralDiscountPercent } from '../../apps/api/src/modules/referral/policy.js';

// DC-059: the formula and code rules, no database. The SQL copy of the formula is tested in tests/referral-db.
const root = fileURLToPath(new URL('../../', import.meta.url));
const plan = JSON.parse(readFileSync(`${root}config/store-offer-plan.v1.json`, 'utf8')) as {
  referralPolicy: { capPercent: number; eligibleFriendCounts: number[]; discountPercentByTier: number[] };
};

describe('referral formula', () => {
  it.each([
    [0, 0], [1, 10], [2, 12], [5, 18], [10, 28], [11, 30],
  ])('%i qualified friends -> %i%%', (friends, percent) => {
    expect(referralDiscountPercent(friends)).toBe(percent);
  });
  it('never exceeds the approved cap, however many friends', () => {
    for (const n of [11, 12, 13, 50, 1000, 1_000_000]) expect(referralDiscountPercent(n)).toBe(REFERRAL_CAP_PERCENT);
    expect(REFERRAL_CAP_PERCENT).toBe(30);
  });
  it('equals the DC-055 configuration for every tier and its cap', () => {
    const { eligibleFriendCounts, discountPercentByTier, capPercent } = plan.referralPolicy;
    expect(capPercent).toBe(REFERRAL_CAP_PERCENT);
    expect(eligibleFriendCounts.map(referralDiscountPercent)).toEqual(discountPercentByTier);
  });
  it('refuses a negative, fractional or non-numeric count', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => referralDiscountPercent(bad)).toThrow(RangeError);
  });
  it('keeps the vesting window equal to the migration', () => {
    const sql = readFileSync(`${root}db/migrations/009_dc059_referral_ledger.sql`, 'utf8');
    expect(sql).toContain(`interval '${REFERRAL_VEST_DAYS} days'`);
    expect(sql).toContain('LEAST(30, 10 + 2 * (qualified - 1))');
  });
});

describe('referral codes', () => {
  it('uses an alphabet without look-alike characters, and the database pattern accepts all of it', () => {
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/);
    expect(new Set(CODE_ALPHABET).size).toBe(CODE_ALPHABET.length);
    expect(CODE_PATTERN.test(CODE_ALPHABET.slice(0, 10))).toBe(true);
    expect(readFileSync(`${root}db/migrations/009_dc059_referral_ledger.sql`, 'utf8')).toContain(CODE_PATTERN.source);
  });
  it('normalizes what a person types', () => {
    expect(normalizeReferralCode(' abcde-fgh23 ')).toBe('ABCDEFGH23');
    expect(normalizeReferralCode('ABCDE FGH23')).toBe('ABCDEFGH23');
  });
  it.each(['', 'short', 'ABCDEFGH2O', 'ABCDEFGH20', 'ABCDEFGH23X', '😀'.repeat(10), 'A'.repeat(41)])('rejects %j', input => {
    expect(normalizeReferralCode(input)).toBeNull();
  });
  it('rejects a value that is not text', () => {
    for (const bad of [undefined, null, 5, {}, ['ABCDEFGH23']]) expect(normalizeReferralCode(bad)).toBeNull();
  });
});
