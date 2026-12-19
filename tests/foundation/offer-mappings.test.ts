import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mappingsPath, validateMappings, type OfferMapping } from '../../scripts/billing/dc060-offer-mappings.mjs';

// DC-060: the verified store offers file. No database; the database side is tested in tests/redemption-db.
const root = new URL('../../', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('config/store-offer-plan.v1.json', root), 'utf8')) as { referralPolicy: { discountPercentByTier: number[]; subscriptionProducts: string[] } };
const file = JSON.parse(readFileSync(mappingsPath, 'utf8')) as { status: string; mappings: unknown[] };

const complete = (platform: 'apple' | 'google', territory = 'US'): OfferMapping[] => plan.referralPolicy.subscriptionProducts.flatMap(productKey =>
  plan.referralPolicy.discountPercentByTier.map(targetPercent => ({
    platform, productKey, targetPercent, territory, mechanism: platform === 'apple' ? 'apple_promotional_offer' : 'google_play_offer',
    storeProductId: `planpal.${productKey}`, offerRef: `offer-${productKey}-${targetPercent}`, regularPriceMinor: 1499, offerPriceMinor: Math.round(1499 * (100 - targetPercent) / 100), currency: 'USD',
    eligibleStates: ['new_or_free', 'active'], sandboxVerifiedAt: '2026-12-01T00:00:00Z', sandboxEvidence: 'sandbox-run-0001',
  })));

describe('DC-060 verified store offers file', () => {
  it('ships empty, so no campaign is open: no offer is asserted that was not proven in a store', () => {
    expect(file.mappings).toEqual([]);
    expect(file.status).toBe('blocked_no_sandbox_verified_offers');
    const result = validateMappings(plan, file);
    expect(result.problems).toEqual([]);
    expect(result.readiness.map(r => [r.platform, r.status])).toEqual([['apple', 'blocked'], ['google', 'blocked']]);
  });

  it('opens a platform and territory only with all 22 offers', () => {
    const full = validateMappings(plan, { schemaVersion: 1, mappings: complete('google') });
    expect(full.problems).toEqual([]);
    expect(full.readiness.find(r => r.platform === 'google')).toMatchObject({ status: 'open', present: 22, required: 22, missing: [] });
    expect(full.readiness.find(r => r.platform === 'apple')?.status).toBe('blocked');
  });

  it('stays blocked and names the missing tier when one is absent', () => {
    const mappings = complete('google').filter(m => !(m.productKey === 'pro_plus_monthly' && m.targetPercent === 30));
    const result = validateMappings(plan, { schemaVersion: 1, mappings });
    expect(result.readiness.find(r => r.platform === 'google')).toMatchObject({ status: 'blocked', present: 21, missing: ['pro_plus_monthly@30%'] });
  });

  it('rejects anything that is not a plain verified offer: extra fields (keys), Apple offer codes, annual plans, bad prices, duplicates', () => {
    const base = complete('google')[0]!;
    const problems = (...entries: unknown[]) => validateMappings(plan, { schemaVersion: 1, mappings: entries }).problems.join('\n');
    expect(problems({ ...base, privateKey: 'x' })).toMatch(/unknown field\(s\) privateKey/);
    expect(problems({ ...complete('apple')[0]!, mechanism: 'apple_offer_code' })).toMatch(/apple supports only apple_promotional_offer/);
    expect(problems({ ...base, productKey: 'pro_annual' })).toMatch(/productKey must be one of/);
    expect(problems({ ...base, targetPercent: 11 })).toMatch(/eleven approved tiers/);
    expect(problems({ ...base, offerPriceMinor: 1499 })).toMatch(/below the regular price/);
    expect(problems({ ...base, sandboxEvidence: '' })).toMatch(/sandboxEvidence/);
    expect(problems({ ...base, eligibleStates: ['everyone'] })).toMatch(/eligibleStates/);
    expect(problems(base, base)).toMatch(/duplicate offer/);
  });

  it('refuses an offer more than 2 points from its tier (a mistyped price), and accepts store price-point drift', () => {
    const base = { ...complete('google')[0]!, regularPriceMinor: 2000, targetPercent: 10 };
    const problems = (offerPriceMinor: number, targetPercent = 10) => validateMappings(plan, { schemaVersion: 1, mappings: [{ ...base, offerPriceMinor, targetPercent }] }).problems.join('\n');
    expect(problems(1800)).toBe('');                 // exactly 10%
    expect(problems(1760)).toBe('');                 // 12%: a store price point 2 points away
    expect(problems(1000)).toMatch(/gives 50% off for the 10% tier/);
    expect(problems(1800, 30)).toMatch(/gives 10% off for the 30% tier/);
  });

  it('uses the same eleven tiers and two products as the migration', () => {
    const sql = readFileSync(new URL('db/migrations/012_dc060_referral_redemption.sql', root), 'utf8');
    const listed = /target_percent integer NOT NULL CHECK \(target_percent IN \(([^)]*)\)\)/.exec(sql)![1]!.split(',').map(x => Number(x.trim()));
    expect(listed).toEqual(plan.referralPolicy.discountPercentByTier);
    expect(sql).toContain("product_key IN ('pro_monthly', 'pro_plus_monthly')");
    expect(plan.referralPolicy.subscriptionProducts).toEqual(['pro_monthly', 'pro_plus_monthly']);
    expect(sql).toContain('= 22'); // 2 products x 11 tiers
  });

  it('writes only to its own ledger tables, never to an invoice, price or charge, and holds no private key', () => {
    const sql = readFileSync(new URL('db/migrations/012_dc060_referral_redemption.sql', root), 'utf8').replace(/--.*$/gm, '');
    const ts = readFileSync(new URL('apps/api/src/modules/referral/redemption.ts', root), 'utf8');
    const written = new Set([...sql.matchAll(/\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/g)].map(m => m[1]));
    expect([...written].sort()).toEqual(['referral_redemption_events', 'referral_redemptions']);
    const tsWrites = [...ts.matchAll(/'(?:INSERT INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/g)].map(m => m[1]);
    // Every ledger write goes through a SQL function. The one direct write is the account's own binding token row, which DC-056's own read creates the same way.
    expect(tsWrites).toEqual(['store_account_bindings']);
    expect(sql + ts).not.toMatch(/PRIVATE KEY/);
  });
});
