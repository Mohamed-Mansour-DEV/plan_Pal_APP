// DC-065 review fixes: the shipped default ceilings against the shipped plan allowances and DC-048 daily counts, per-payer
// month counters, the self-healing in-flight slot, and the purge of finished quota and request windows.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { purgeExpired } from '../../apps/api/src/data/retention.ts';
import { CLASSIFICATION_TOKEN_ESTIMATE } from '../../apps/api/src/modules/jobs/worker.ts';
import { DEFAULT_BUDGET_POLICY, mergePolicy, PolicyError } from '../../apps/api/src/modules/usage/budget-policy.ts';
import { DEFAULT_USAGE_LIMITS, refusalReason } from '../../apps/api/src/modules/usage/governor.ts';
import { estimateMicros } from '../../apps/api/src/modules/usage/ledger.ts';
import { verifyLedger } from '../../apps/api/src/modules/usage/ledger-report.ts';
import { DEFAULT_PLAN_POLICY } from '../../apps/api/src/modules/usage/plan.ts';
import { PRICE_BOOK, priceFor } from '../../apps/api/src/modules/usage/pricing.ts';
import { createLedgerEnv, owners, subscribe } from './helpers.mjs';

let env;
beforeAll(async () => { env = await createLedgerEnv(); env.quiet(); }, 180000);
afterAll(async () => { await env?.drop?.(); });
beforeEach(async () => { await env.reset(); });

const healthy = async () => expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
/** DC-048 daily counts out of the way, for tests that look at the month. */
const NO_DAILY = {
  owner: { aiJobsPerDay: 1e9, tokensPerDay: 1e12, audioSecondsPerDay: 1e9 },
  global: { aiJobsPerDay: 1e9, tokensPerDay: 1e12, audioSecondsPerDay: 1e9 },
  spike: { callsPerWindow: 1e9, costMicrosPerWindow: 1e15 },
};
/** Default ceilings, except the per-day ones (money and request windows), to play a month of use in one test. */
const MONTH_ONLY = mergePolicy(DEFAULT_BUDGET_POLICY, {
  owner: { moneyMicrosPerDay: 1_000_000_000, rate: { command: { perMinute: 100_000, perDay: 100_000 }, voice: { perMinute: 100_000, perDay: 100_000 } } },
});
const classification = (owner) => ({
  owner, feature: 'classification', model: 'gpt-x', background: true, inputTokens: CLASSIFICATION_TOKEN_ESTIMATE.input, outputTokens: CLASSIFICATION_TOKEN_ESTIMATE.output,
});
/** Reserve and settle like the classification worker (no provider usage report, delivered) until the first refusal. */
async function runUntilRefused(gov, make, max) {
  let admitted = 0;
  for (let i = 0; i < max; i += 1) {
    const r = await gov.reserve(make());
    if (!r.ok) return { admitted, refusal: refusalReason(r.refusal) };
    await gov.settle(r.ticket, null, true);
    admitted += 1;
  }
  return { admitted, refusal: null };
}

describe('the default ceilings never refuse what the plan or the DC-048 daily counts allow', () => {
  it('holds on paper: worst-case cost of each allowance, from the shipped plan, usage and price defaults', () => {
    const at = new Date().toISOString();
    const bounds = DEFAULT_BUDGET_POLICY.request;
    const jobs = ['command', 'classification'].map((feature) => ({
      micros: estimateMicros(PRICE_BOOK, 'openai', 'gpt-x', { inputTokens: bounds[feature].maxInputTokens, outputTokens: bounds[feature].maxOutputTokens, audioSeconds: 0 }, at),
      tokens: bounds[feature].maxInputTokens + bounds[feature].maxOutputTokens,
    }));
    const perJob = { micros: Math.max(...jobs.map((j) => j.micros)), tokens: Math.max(...jobs.map((j) => j.tokens)) };
    const perAudioSecond = estimateMicros(PRICE_BOOK, 'openai', 'gpt-x', { inputTokens: 0, outputTokens: 0, audioSeconds: 1 }, at);
    for (const tier of ['pro', 'pro_plus']) {
      const allowance = DEFAULT_PLAN_POLICY[tier];
      const ceiling = DEFAULT_BUDGET_POLICY.owner.perClass[tier];
      expect(ceiling.moneyMicrosPerMonth, `${tier} money`).toBeGreaterThanOrEqual(allowance.ai_job * perJob.micros + allowance.audio_second * perAudioSecond);
      expect(ceiling.tokensPerMonth, `${tier} tokens`).toBeGreaterThanOrEqual(allowance.ai_job * perJob.tokens);
    }
    const dearestToken = Math.max(priceFor('openai', 'gpt-x', 'input_token', at, PRICE_BOOK).pricePerMillionUnits, priceFor('openai', 'gpt-x', 'output_token', at, PRICE_BOOK).pricePerMillionUnits);
    const daily = DEFAULT_USAGE_LIMITS.owner;
    expect(DEFAULT_BUDGET_POLICY.owner.moneyMicrosPerDay).toBeGreaterThanOrEqual(daily.tokensPerDay * dearestToken + daily.audioSecondsPerDay * perAudioSecond);
  });

  it('a Pro subscriber gets all 300 plan jobs at the worst-case estimate; the 301st is refused by the plan, not the budget', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner, 'pro');
    const [gov] = env.ledgerGovernors(MONTH_ONLY, NO_DAILY, DEFAULT_PLAN_POLICY);
    expect(await runUntilRefused(gov, () => classification(owner), 400)).toEqual({ admitted: DEFAULT_PLAN_POLICY.pro.ai_job, refusal: 'plan_allowance' });
    await healthy();
  });

  it('the same for Pro Plus and its 1,000 jobs', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner, 'pro_plus');
    const [gov] = env.ledgerGovernors(MONTH_ONLY, NO_DAILY, DEFAULT_PLAN_POLICY);
    expect(await runUntilRefused(gov, () => classification(owner), 1_100)).toEqual({ admitted: DEFAULT_PLAN_POLICY.pro_plus.ai_job, refusal: 'plan_allowance' });
  }, 120000);

  it('in one day with every default, the DC-048 daily token count stops classification before the money ceiling does', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner, 'pro_plus');
    const [gov] = env.ledgerGovernors(DEFAULT_BUDGET_POLICY, {}, DEFAULT_PLAN_POLICY);
    const result = await runUntilRefused(gov, () => classification(owner), 500);
    expect(result.refusal).toBe('owner_daily_token');
    expect(result.admitted).toBe(Math.floor(DEFAULT_USAGE_LIMITS.owner.tokensPerDay / (CLASSIFICATION_TOKEN_ESTIMATE.input + CLASSIFICATION_TOKEN_ESTIMATE.output)));
  });
});

describe('month counters are kept per payer class', () => {
  it('units bought after the plan allowance is used are all usable: plan spend does not count against the wallet ceiling', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner, 'pro');
    const plan = { ...DEFAULT_PLAN_POLICY, pro: { ...DEFAULT_PLAN_POLICY.pro, ai_job: 170 } };
    const [gov] = env.ledgerGovernors(MONTH_ONLY, NO_DAILY, plan);
    expect(await runUntilRefused(gov, () => classification(owner), 200)).toEqual({ admitted: 170, refusal: 'plan_allowance' });
    await gov.plan.grantWallet({ owner, platform: 'test', purchaseRef: `defaults-${owner}`, unit: 'ai_job', units: 100 });
    const command = () => ({ owner, feature: 'command', model: 'gpt-x', inputTokens: 2_000, outputTokens: 800 });
    const result = await runUntilRefused(gov, command, 150);
    expect(result).toEqual({ admitted: 100, refusal: 'plan_allowance' }); // every bought unit used; then the plan meter's own refusal, not a budget one
    const rows = await env.sql(`SELECT payer, spent_micros::bigint AS spent FROM budget_period_owner WHERE owner_id = $1 AND kind = 'month' ORDER BY payer`, [owner]);
    expect(rows.map((row) => row.payer)).toEqual(['pro', 'wallet']);
    await healthy();
  });

  it('day rows stay one per person (payer all), and the table refuses a day row for one payer', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner, 'pro');
    const [gov] = env.ledgerGovernors(MONTH_ONLY, NO_DAILY, DEFAULT_PLAN_POLICY);
    await runUntilRefused(gov, () => classification(owner), 2);
    expect(await env.sql(`SELECT payer FROM budget_period_owner WHERE owner_id = $1 AND kind = 'day'`, [owner])).toEqual([{ payer: 'all' }]);
    await expect(env.sql(`INSERT INTO budget_period_owner(owner_id, kind, payer, period_start, period_end) VALUES ($1, 'day', 'pro', now(), now() + interval '1 day')`, [owner]))
      .rejects.toMatchObject({ code: '23514' });
  });
});

describe('a foreground request left open by a crash does not lock the person out', () => {
  const command = (owner) => ({ owner, feature: 'command', model: 'gpt-x', funded: true, inputTokens: 1_000, outputTokens: 400 });

  it('is still refused while it could be running, and closed by the next reserve once it is too old to be', async () => {
    const [owner] = owners(1);
    const [gov, other] = env.ledgerGovernors(DEFAULT_BUDGET_POLICY);
    const lost = await gov.reserve(command(owner));
    expect(lost.ok).toBe(true); // the process dies here: no settle
    const early = await other.reserve(command(owner));
    expect(early.ok).toBe(false);
    expect(early.refusal.reason).toBe('owner_open_operations');
    await env.sql(`UPDATE budget_reservation SET created_at = now() - interval '3 minutes' WHERE operation_id = $1`, [lost.ticket.operationId]);
    const next = await other.reserve(command(owner));
    expect(next.ok).toBe(true);
    expect((await env.sql('SELECT state FROM budget_reservation WHERE operation_id = $1', [lost.ticket.operationId]))[0].state).toBe('reconciled');
    expect((await env.sql('SELECT basis, micros::int AS micros FROM budget_spend WHERE operation_id = $1', [lost.ticket.operationId]))[0])
      .toEqual({ basis: 'estimated', micros: lost.ticket.ledger.estMicros }); // the worst-case cost is kept
    await other.settle(next.ticket, null, true);
    await gov.settle(lost.ticket, null, true); // the lost request's own settle, if it ever came, writes nothing
    await healthy();
  });

  it('closes only that person\'s foreground rows: others\' and background rows wait for the scheduled reconcile', async () => {
    const [owner, neighbour] = owners(2);
    const [gov] = env.ledgerGovernors(DEFAULT_BUDGET_POLICY);
    const mine = await gov.reserve(command(owner));
    const theirs = await gov.reserve(command(neighbour));
    const background = await gov.reserve({ ...classification(owner), funded: true });
    await env.sql(`UPDATE budget_reservation SET created_at = now() - interval '3 minutes'`);
    expect((await gov.reserve(command(owner))).ok).toBe(true);
    const states = Object.fromEntries((await env.sql('SELECT operation_id, state FROM budget_reservation')).map((row) => [row.operation_id, row.state]));
    expect(states[mine.ticket.operationId]).toBe('reconciled');
    expect(states[theirs.ticket.operationId]).toBe('reserved');
    expect(states[background.ticket.operationId]).toBe('reserved');
  });

  it('refuses a policy that would close a foreground request in under a minute', () => {
    expect(() => mergePolicy(DEFAULT_BUDGET_POLICY, { reconcile: { foregroundReservedMaxAgeSeconds: 30 } })).toThrow(PolicyError);
  });
});

describe('finished quota and request windows are purged', () => {
  it('deletes windows that ended before the grace cutoff from the three window tables, and keeps current ones', async () => {
    const [owner] = owners(1);
    const [gov] = env.ledgerGovernors(DEFAULT_BUDGET_POLICY);
    const r = await gov.reserve({ owner, feature: 'command', model: 'gpt-x', funded: true, inputTokens: 100, outputTokens: 100 });
    await gov.settle(r.ticket, null, true);
    const current = {};
    for (const table of ['budget_rate_owner', 'usage_quota_owner', 'usage_quota_global']) {
      current[table] = Number((await env.sql(`SELECT count(*)::int AS n FROM ${table}`))[0].n);
      expect(current[table], table).toBeGreaterThan(0);
    }
    await env.sql(`INSERT INTO budget_rate_owner(owner_id, bucket, window_seconds, window_start, used) VALUES
      ($1, 'command', 60, now() - interval '3 days', 1), ($1, 'command', 86400, now() - interval '3 days', 1)`, [owner]);
    await env.sql(`INSERT INTO usage_quota_owner(owner_id, unit, window_seconds, window_start, used) VALUES ($1, 'ai_job', 86400, now() - interval '3 days', 1)`, [owner]);
    await env.sql(`INSERT INTO usage_quota_global(unit, window_seconds, window_start, used) VALUES ('ai_job', 86400, now() - interval '3 days', 1), ('provider_call', 60, now() - interval '2 days', 1)`);
    const result = await purgeExpired(env.replicas[0], new Date(), { historyHotDays: 180, expiredGraceHours: 24 }, { batchSize: 1, maxBatches: 100, jitterMs: 0 });
    expect([result.budgetRateWindows.deleted, result.usageQuotaOwnerWindows.deleted, result.usageQuotaGlobalWindows.deleted]).toEqual([2, 1, 2]);
    for (const table of Object.keys(current)) expect(Number((await env.sql(`SELECT count(*)::int AS n FROM ${table}`))[0].n), table).toBe(current[table]);
  });
});
