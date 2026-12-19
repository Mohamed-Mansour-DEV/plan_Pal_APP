import { randomUUID } from 'node:crypto';
import { DEFAULT_BUDGET_POLICY, mergePolicy } from '../../apps/api/src/modules/usage/budget-policy.ts';
import { UsageGovernor } from '../../apps/api/src/modules/usage/governor.ts';
import { BudgetLedger } from '../../apps/api/src/modules/usage/ledger.ts';
import { PlanMeter } from '../../apps/api/src/modules/usage/plan.ts';
import { configureLogging } from '../../apps/api/src/observability/log.ts';
import { createReplicas as usageReplicas, limits } from '../usage-db/helpers.mjs';

export { identity, consentGranted, limits, multipartAudio, shared, wav } from '../usage-db/helpers.mjs';

/** One request worth 6,500 micro-USD at the ASSUMED price book: 1,000 input tokens x 2.5 + 400 output tokens x 10. */
export const REQUEST = Object.freeze({ inputTokens: 1000, outputTokens: 400 });
export const REQUEST_MICROS = 6_500;
export const REQUEST_TOKENS = 1_400;

const ROOMY = {
  request: { maxInputTokens: 3000, maxOutputTokens: 800, maxAudioSeconds: 30 },
  owner: {
    moneyMicrosPerDay: 1_000_000_000, openOperations: 1000,
    perClass: Object.fromEntries(['pro', 'pro_plus', 'wallet', 'funded'].map((c) => [c, { moneyMicrosPerMonth: 1_000_000_000, tokensPerMonth: 1_000_000_000 }])),
    rate: { command: { perMinute: 100_000, perDay: 100_000 }, voice: { perMinute: 100_000, perDay: 100_000 } },
  },
  global: { moneyMicrosPerDay: 1_000_000_000_000, openOperations: 100_000 },
};
const merge = (a, b) => (b && typeof b === 'object' && !Array.isArray(b)
  ? Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, merge(a?.[k], b[k])])) : (b === undefined ? a : b));

/** A policy with roomy ceilings, so a test sets only the one it exercises: `roomy({ owner: { openOperations: 1 } })`. */
export const roomy = (patch = {}) => mergePolicy(DEFAULT_BUDGET_POLICY, merge(ROOMY, patch));

/** Two replicas (two independent pools) on one scratch database, plus a reset that clears the ledger too. */
export async function createLedgerEnv() {
  const env = await usageReplicas();
  const lines = [];
  return {
    ...env,
    lines,
    capture() { lines.length = 0; configureLogging({ service: 'api', sink: (line) => lines.push(JSON.parse(line)) }); },
    quiet() { configureLogging({ service: 'api', sink: null }); },
    events: (name) => lines.filter((line) => line.event === name),
    async reset() {
      await env.reset();
      await env.admin.query(`DELETE FROM budget_spend; DELETE FROM budget_reservation; DELETE FROM budget_period_owner; DELETE FROM budget_period_global;
        DELETE FROM budget_rate_owner; DELETE FROM budget_policy; DELETE FROM plan_usage_ledger; DELETE FROM usage_wallets; DELETE FROM plan_usage;
        DELETE FROM store_subscriptions; DELETE FROM command_drafts; DELETE FROM jobs;`);
    },
    /** One governor per replica, each with its own ledger object over the SAME database. */
    ledgerGovernors(budget = roomy(), usage = {}, withPlan = null) {
      return env.replicas.map((database) => new UsageGovernor(database, limits(usage), {
        ledger: new BudgetLedger(budget), ...(withPlan ? { plan: new PlanMeter(database, withPlan) } : {}),
      }));
    },
  };
}

let refCounter = 0;
export async function subscribe(sql, owner, tier = 'pro') {
  await sql('INSERT INTO user_profiles(owner_id) VALUES ($1) ON CONFLICT DO NOTHING', [owner]);
  const ref = `budget-sub-${++refCounter}-${Date.now()}`;
  await sql(`INSERT INTO store_subscriptions(platform, subscription_ref, owner_id, product_id, tier, state, auto_renew, period_end, last_event_at, last_event_id)
    VALUES ('apple', $1, $2, $3, $4, 'active', true, now() + interval '20 days', now(), $1)`,
  [ref, owner, tier === 'pro' ? 'planpal.pro.monthly' : 'planpal.pro-plus.monthly', tier]);
}

export const request = (owner, patch = {}) => ({ owner, feature: 'command', model: 'test-model', ...REQUEST, ...patch });
export const owners = (n) => Array.from({ length: n }, () => randomUUID());
