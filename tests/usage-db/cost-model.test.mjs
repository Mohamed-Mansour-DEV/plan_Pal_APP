// DC-048: the cost model and the dated price book. Pure computation, no database.
import { describe, expect, it } from 'vitest';
import { ACCOUNT_SCENARIOS, PAID_SHARES, limitCeilings, monthlyCostMicros, monthlyUnits, renderReport, scenarios } from '../../scripts/cost/cost-model.mjs';
import { costMicros, PRICE_BOOK, priceFor } from '../../apps/api/src/modules/usage/pricing.ts';
import { ConfigurationError } from '../../apps/api/src/config.ts';
import { DEFAULT_USAGE_LIMITS, readUsageLimits } from '../../apps/api/src/modules/usage/governor.ts';

describe('price book', () => {
  it('marks every entry as an assumed placeholder with a date, a currency and where to confirm it', () => {
    for (const entry of PRICE_BOOK.entries) {
      expect(entry.source).toMatch(/ASSUMED/);
      expect(entry.source).toMatch(/Owner: confirm/);
      expect(entry.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.currency).toBe('USD');
    }
    expect(PRICE_BOOK.version).toMatch(/^assumed-/);
  });

  it('prices by date: the newest entry that has started wins, and an exact model beats the wildcard', () => {
    const book = { version: 'test', entries: [
      { provider: 'p', model: '*', unit: 'input_token', pricePerMillionUnits: 1, currency: 'USD', effectiveFrom: '2026-01-01', source: 'x' },
      { provider: 'p', model: '*', unit: 'input_token', pricePerMillionUnits: 2, currency: 'USD', effectiveFrom: '2026-06-01', source: 'x' },
      { provider: 'p', model: 'm1', unit: 'input_token', pricePerMillionUnits: 9, currency: 'USD', effectiveFrom: '2026-06-01', source: 'x' },
    ] };
    expect(priceFor('p', 'other', 'input_token', '2026-03-01', book).pricePerMillionUnits).toBe(1);
    expect(priceFor('p', 'other', 'input_token', '2026-06-01T00:00:00Z', book).pricePerMillionUnits).toBe(2);
    expect(priceFor('p', 'm1', 'input_token', '2026-07-01', book).pricePerMillionUnits).toBe(9);
    expect(() => priceFor('p', 'm1', 'input_token', '2025-12-31', book)).toThrow(/No price/);
    expect(costMicros(book.entries[1], 1000)).toBe(2000);
  });
});

describe('cost model', () => {
  it('produces the 100k, 1m and 10m account scenarios at every paid share', () => {
    const s = scenarios();
    expect(ACCOUNT_SCENARIOS).toEqual([100_000, 1_000_000, 10_000_000]);
    expect(s.rows).toHaveLength(ACCOUNT_SCENARIOS.length * PAID_SHARES.length);
    for (const accounts of ACCOUNT_SCENARIOS) expect(s.rows.filter(r => r.accounts === accounts).map(r => r.share)).toEqual(PAID_SHARES);
  });

  it('computes from the stated assumptions: one paid account, then linear scaling with the paid accounts', () => {
    const units = monthlyUnits();
    expect(units).toEqual({ inputTokens: 1_008_000, outputTokens: 240_000, audioSeconds: 320, aiJobs: 460 });
    expect(monthlyCostMicros(units)).toBe(2_520_000 + 2_400_000 + 32_000); // 4.952 assumed currency units
    const s = scenarios();
    const base = ACCOUNT_SCENARIOS.map(a => s.rows.find(r => r.accounts === a && r.share === 0.05));
    expect(base.map(r => r.paid)).toEqual([5_000, 50_000, 500_000]);
    expect(base[1].demandMicros).toBe(base[0].demandMicros * 10);
    expect(base[2].demandMicros).toBe(base[0].demandMicros * 100);
  });

  it('bounds every scenario by the global limits, whatever the account count', () => {
    const s = scenarios();
    const { global, perPaidAccount } = limitCeilings();
    expect(global).toBeGreaterThan(0);
    expect(perPaidAccount).toBeGreaterThan(0);
    for (const row of s.rows) {
      expect(row.cappedMicros).toBe(Math.min(row.demandMicros, global));
      expect(row.exceedsGlobalCap).toBe(row.demandMicros > global);
    }
    expect(s.rows.some(r => r.exceedsGlobalCap)).toBe(true); // the default global caps are a safety net, below 10m-account demand
    expect(s.rows.some(r => !r.exceedsGlobalCap)).toBe(true);
  });

  it('labels the report as assumptions and states that nothing in it is measured', () => {
    const report = renderReport();
    expect(report).toMatch(/Every number below is an ASSUMPTION/);
    expect(report).toMatch(/not a vendor price/);
    expect(report).toMatch(/Nothing in this report\./);
    expect(report).toMatch(/\| 10,000,000 \| 5% \(base\) \| 500,000 \|/);
    expect(renderReport()).toBe(report); // deterministic
  });
});

describe('limit settings', () => {
  it('reads optional overrides and rejects bad values by variable name only', () => {
    expect(readUsageLimits({})).toEqual(DEFAULT_USAGE_LIMITS);
    expect(readUsageLimits({ USAGE_OWNER_JOBS_PER_DAY: '7' }).owner.aiJobsPerDay).toBe(7);
    let thrown;
    try { readUsageLimits({ USAGE_OWNER_JOBS_PER_DAY: '0', USAGE_SPIKE_WINDOW_SECONDS: 'secret-looking-value' }); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(ConfigurationError);
    expect(thrown.message).toContain('USAGE_OWNER_JOBS_PER_DAY');
    expect(thrown.message).toContain('USAGE_SPIKE_WINDOW_SECONDS');
    expect(thrown.message).not.toContain('secret-looking-value');
  });
});
