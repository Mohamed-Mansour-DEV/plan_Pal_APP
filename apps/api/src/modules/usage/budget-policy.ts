/**
 * DC-065: the versioned budget policy.
 *
 * One policy document drives the money, token, concurrency and request-window ceilings of the budget ledger
 * (ledger.ts). Source of the values, in this order:
 *   1. the built-in defaults below (config, ALL ASSUMED, never owner-approved);
 *   2. the newest `budget_policy` row whose effective_from has passed (a PARTIAL document merged over 1).
 * The version in force is stored on every reservation, so an audit can say which numbers admitted a request.
 *
 * The DC-048 daily counts (`UsageLimits`, USAGE_*) and the DC-058 monthly allowances (`PlanPolicy`, PLAN_*) stay
 * where they are: `describePolicy` lays all three side by side for operators, and the ledger enforces them in the
 * same transaction, with the same period definitions (SQL function budget_period_start).
 *
 * MONEY: micro-USD from the DC-048 price book (pricing.ts, ASSUMED prices). Every money figure here is therefore
 * an assumption until the owner approves the unit economics (Section 20.2 / 21).
 */
import { ConfigurationError } from '../../config.js';
import { LIMITS, readOwnerLimits } from '../../security/limits.js';
import type { UsageLimits } from './governor.js';
import type { PlanPolicy } from './plan.js';

export type BudgetClass = 'pro' | 'pro_plus' | 'wallet' | 'funded';
export const BUDGET_CLASSES: readonly BudgetClass[] = ['pro', 'pro_plus', 'wallet', 'funded'];
export type RateBucket = 'command' | 'voice';
export const RATE_BUCKETS: readonly RateBucket[] = ['command', 'voice'];

export type BudgetPolicy = Readonly<{
  /** Per-request bounds by feature (Section 20.2). Larger requests are rejected, never truncated. */
  request: Readonly<Record<'command' | 'voice' | 'classification', Readonly<{ maxInputTokens: number; maxOutputTokens: number; maxAudioSeconds: number }>>>;
  owner: Readonly<{
    /** Money one owner may reserve or spend per UTC day, any payer. */
    moneyMicrosPerDay: number;
    /** Foreground paid operations in flight per owner (command, voice). Section 20.2: one. */
    openOperations: number;
    /** Money and tokens per owner per UTC month, by who pays. Tokens: paid usage only (no free allocation exists). */
    perClass: Readonly<Record<BudgetClass, Readonly<{ moneyMicrosPerMonth: number; tokensPerMonth: number }>>>;
    /** Shared request windows (fixed windows, database clock) for the paid provider routes. */
    rate: Readonly<Record<RateBucket, Readonly<{ perMinute: number; perDay: number }>>>;
  }>;
  global: Readonly<{ moneyMicrosPerDay: number; openOperations: number }>;
  /** A reservation that leaves a ceiling this full (percent) raises BudgetNearCeiling. */
  alertPercent: number;
  reconcile: Readonly<{
    /** An open 'reserved' row older than this is a crash leftover and is reconciled. */
    reservedMaxAgeSeconds: number;
    /**
     * The same for foreground requests (command, voice), whose provider call is capped at 20 s. They hold the person's one
     * in-flight slot, so a crash leftover is closed this soon, also by `reserve` itself when that slot is the only obstacle.
     */
    foregroundReservedMaxAgeSeconds: number;
    /** A timeout ('unknown') keeps its money reserved for at least this long. */
    unknownHoldSeconds: number;
    batch: number;
  }>;
}>;

/**
 * ASSUMED starting values. NOT approved. Sized so a money or token ceiling never refuses use that the plan or the DC-048
 * daily counts already allow, even when every call is booked at the worst case its request bounds permit (the classification
 * worker settles without a provider usage report, so its estimate IS the booked spend). At the assumed price book:
 *   worst ai_job  = classification bound, 3,000 in x 2.5 + 1,500 out x 10 = 22,500 micro-USD and 4,500 tokens
 *   audio second  = 100 micro-USD
 *   Pro           = 300 jobs + 3,600 s    =  7,110,000 micro-USD, 1,350,000 tokens  -> ceiling  9,000,000 / 1,700,000
 *   Pro Plus      = 1,000 jobs + 10,800 s = 23,580,000 micro-USD, 4,500,000 tokens  -> ceiling 30,000,000 / 5,700,000
 *   one UTC day   = DC-048 500,000 tokens, all priced as output (10) + 1,800 s = 5,180,000             -> ceiling 5,500,000
 * tests/budget-db/defaults.test.mjs recomputes these from the plan, usage and price defaults and fails if a ceiling falls below.
 */
export const DEFAULT_BUDGET_POLICY: BudgetPolicy = Object.freeze({
  // Section 20.2 proposes 3,000 input / 500 output tokens / 30 s. The commands route already asks for up to 800 output tokens and
  // classification reserves 1,500 (CLASSIFICATION_TOKEN_ESTIMATE), so those are the starting bounds; the owner decides on 500.
  request: Object.freeze({
    command: Object.freeze({ maxInputTokens: 3_000, maxOutputTokens: 800, maxAudioSeconds: 0 }),
    voice: Object.freeze({ maxInputTokens: 3_000, maxOutputTokens: 800, maxAudioSeconds: LIMITS.audioSeconds }),
    classification: Object.freeze({ maxInputTokens: 3_000, maxOutputTokens: 1_500, maxAudioSeconds: 0 }),
  }),
  owner: Object.freeze({
    moneyMicrosPerDay: 5_500_000, // 5.50 USD a day per owner (assumed prices): above anything the DC-048 daily counts allow
    openOperations: 1,
    perClass: Object.freeze({
      pro: Object.freeze({ moneyMicrosPerMonth: 9_000_000, tokensPerMonth: 1_700_000 }),
      pro_plus: Object.freeze({ moneyMicrosPerMonth: 30_000_000, tokensPerMonth: 5_700_000 }),
      // Bought units: their own counter (month rows are per payer), so plan use never spends this. Pack sizes are not decided yet.
      wallet: Object.freeze({ moneyMicrosPerMonth: 4_000_000, tokensPerMonth: 1_200_000 }),
      funded: Object.freeze({ moneyMicrosPerMonth: 6_000_000, tokensPerMonth: 2_000_000 }),
    }),
    rate: Object.freeze({
      command: Object.freeze({ perMinute: LIMITS.commandsPerMinute, perDay: LIMITS.commandsPerDay }),
      voice: Object.freeze({ perMinute: LIMITS.transcriptionsPerMinute, perDay: LIMITS.transcriptionsPerDay }),
    }),
  }),
  global: Object.freeze({ moneyMicrosPerDay: 1_500_000_000, openOperations: 200 }), // above the DC-048 spend alert (1,000 USD/day)
  alertPercent: 80,
  reconcile: Object.freeze({ reservedMaxAgeSeconds: 900, foregroundReservedMaxAgeSeconds: 120, unknownHoldSeconds: 3_600, batch: 200 }),
});

export class PolicyError extends Error {
  constructor(readonly paths: readonly string[]) { super(`Invalid budget policy: ${paths.join(', ')}`); this.name = 'PolicyError'; }
}

const MAX_VALUE = 1_000_000_000_000_000; // 1e15: far above any real ceiling, safe in a JS integer and a bigint

/**
 * Merges a partial document over `base`. Unknown keys and non-integers, negatives or huge numbers are errors
 * (a typo must stop the change, not silently keep the old ceiling). Names the path only, never the value.
 */
export function mergePolicy(base: BudgetPolicy, doc: unknown): BudgetPolicy {
  const errors: string[] = [];
  const walk = (basePart: unknown, docPart: unknown, path: string): unknown => {
    if (docPart === undefined) return basePart;
    if (typeof basePart === 'number') {
      if (typeof docPart !== 'number' || !Number.isSafeInteger(docPart) || docPart < 0 || docPart > MAX_VALUE) { errors.push(path); return basePart; }
      return docPart;
    }
    if (!docPart || typeof docPart !== 'object' || Array.isArray(docPart)) { errors.push(path); return basePart; }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(docPart)) if (!(key in (basePart as object))) errors.push(`${path}.${key}`);
    for (const [key, value] of Object.entries(basePart as object)) out[key] = walk(value, (docPart as Record<string, unknown>)[key], `${path}.${key}`);
    return out;
  };
  const merged = walk(base, doc, 'policy') as BudgetPolicy;
  if (errors.length) throw new PolicyError(errors);
  const problems: string[] = [];
  if (merged.alertPercent < 1 || merged.alertPercent > 100) problems.push('policy.alertPercent');
  for (const feature of ['command', 'voice', 'classification'] as const) {
    if (merged.request[feature].maxInputTokens < 1 || merged.request[feature].maxOutputTokens < 1) problems.push(`policy.request.${feature}`);
  }
  if (merged.owner.openOperations < 1 || merged.global.openOperations < 1) problems.push('policy.openOperations');
  // Below a minute a slow but live foreground request (20 s per provider attempt) could be closed under it.
  if (merged.reconcile.foregroundReservedMaxAgeSeconds < 60) problems.push('policy.reconcile.foregroundReservedMaxAgeSeconds');
  for (const bucket of RATE_BUCKETS) {
    const { perMinute, perDay } = merged.owner.rate[bucket];
    if (perMinute < 1 || perDay < perMinute) problems.push(`policy.owner.rate.${bucket}`);
  }
  if (problems.length) throw new PolicyError(problems);
  return deepFreeze(merged);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') for (const inner of Object.values(value)) deepFreeze(inner);
  return Object.freeze(value);
}

/** Defaults, with the DC-029 request windows following their TRANSCRIPTIONS_* / COMMANDS_* settings. */
export function readBudgetPolicy(env: Readonly<Record<string, string | undefined>>): BudgetPolicy {
  const rate = readOwnerLimits(env);
  try {
    return mergePolicy(DEFAULT_BUDGET_POLICY, { owner: { rate: { command: rate.commands, voice: rate.transcription } } });
  } catch (error) {
    if (error instanceof PolicyError) throw new ConfigurationError([...error.paths]);
    throw error;
  }
}

/** Every ceiling in one place, for operators: DC-048 daily counts, DC-058 monthly allowances, DC-065 ledger. */
export function describePolicy(input: { usage: UsageLimits; plan: PlanPolicy; budget: BudgetPolicy; version: number }) {
  return {
    version: input.version,
    daily: { owner: input.usage.owner, global: input.usage.global },
    monthlyAllowance: input.plan,
    budget: input.budget,
    note: 'Every value is an ASSUMED starting value until the owner approves the unit economics.',
  };
}
