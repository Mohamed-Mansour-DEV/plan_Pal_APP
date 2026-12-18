/**
 * DC-048 cost model. Computes monthly AI cost scenarios at 100k, 1m and 10m accounts.
 *
 *   npm run cost:model            writes docs/evidence/dc048/cost-model.md and prints it
 *   npm run cost:model -- --stdout   prints only
 *
 * EVERY input here is an ASSUMPTION. Prices come from the dated, versioned price book
 * (apps/api/src/modules/usage/pricing.ts), whose values are placeholders, not vendor prices. Usage per
 * account and the free/paid mix are planning guesses. Nothing in this report is measured. The only
 * measured values in DC-048 are in overhead-measurement.json (metering overhead on a local database).
 * The output is deterministic: the same inputs always give the same report.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { costMicros, PRICE_BOOK, priceFor } from '../../apps/api/src/modules/usage/pricing.ts';
import { DEFAULT_USAGE_LIMITS } from '../../apps/api/src/modules/usage/governor.ts';

export const ACCOUNT_SCENARIOS = [100_000, 1_000_000, 10_000_000];
/** ASSUMED share of accounts that are paid (Free has no AI features: Execution Blueprint section 21). */
export const PAID_SHARES = [0.02, 0.05, 0.1];
export const BASE_PAID_SHARE = 0.05;
/** ASSUMED usage of ONE paid account in a month. */
export const PROFILE = Object.freeze({
  commands: { perMonth: 120, inputTokens: 900, outputTokens: 250 },
  voice: { perMonth: 40, seconds: 8 },
  classification: { perMonth: 300, inputTokens: 3_000, outputTokens: 700 },
});
const PRICE_DATE = '2026-12-31';
const MODEL = 'assumed-model';

const price = (unit) => priceFor('openai', MODEL, unit, PRICE_DATE);
const usd = (micros) => micros / 1e6;
const fmt = (value) => value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const fmtUsd = (value) => '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Tokens and audio seconds ONE paid account uses in a month under PROFILE. */
export function monthlyUnits(profile = PROFILE) {
  return {
    inputTokens: profile.commands.perMonth * profile.commands.inputTokens + profile.classification.perMonth * profile.classification.inputTokens,
    outputTokens: profile.commands.perMonth * profile.commands.outputTokens + profile.classification.perMonth * profile.classification.outputTokens,
    audioSeconds: profile.voice.perMonth * profile.voice.seconds,
    aiJobs: profile.commands.perMonth + profile.voice.perMonth + profile.classification.perMonth,
  };
}

export function monthlyCostMicros(units) {
  return costMicros(price('input_token'), units.inputTokens) + costMicros(price('output_token'), units.outputTokens)
    + costMicros(price('audio_second'), units.audioSeconds) + costMicros(price('ai_job'), units.aiJobs);
}

/** Highest monthly spend the DATABASE limits allow, whatever the number of accounts (30 days, quotas fully used). */
export function limitCeilings(limits = DEFAULT_USAGE_LIMITS) {
  const units = monthlyUnits();
  const blendedTokenMicros = (costMicros(price('input_token'), units.inputTokens) + costMicros(price('output_token'), units.outputTokens)) / (units.inputTokens + units.outputTokens);
  const audio = price('audio_second').pricePerMillionUnits;
  return {
    blendedTokenMicros,
    perPaidAccount: Math.round((limits.owner.tokensPerDay * blendedTokenMicros + limits.owner.audioSecondsPerDay * audio) * 30),
    global: Math.round((limits.global.tokensPerDay * blendedTokenMicros + limits.global.audioSecondsPerDay * audio) * 30),
  };
}

export function scenarios() {
  const units = monthlyUnits();
  const perPaid = monthlyCostMicros(units);
  const ceilings = limitCeilings();
  return {
    units, perPaid, ceilings,
    rows: ACCOUNT_SCENARIOS.flatMap((accounts) => PAID_SHARES.map((share) => {
      const paid = Math.round(accounts * share);
      const demand = perPaid * paid;
      return { accounts, share, paid, demandMicros: demand, cappedMicros: Math.min(demand, ceilings.global), exceedsGlobalCap: demand > ceilings.global };
    })),
  };
}

export function renderReport() {
  const s = scenarios();
  const p = PROFILE;
  const lines = [];
  const out = (line = '') => lines.push(line);
  out('# DC-048 cost model');
  out();
  out('> **Every number below is an ASSUMPTION, not a measurement and not a quote.** Prices are placeholders from the');
  out(`> price book \`${PRICE_BOOK.version}\` (\`apps/api/src/modules/usage/pricing.ts\`). Usage per account and the paid share are planning guesses.`);
  out('> The owner must replace prices with the provider\'s current published prices and the real contract, then re-run `npm run cost:model`.');
  out('> Infrastructure, support, payment fees and taxes are not included. Currency: USD (assumed).');
  out();
  out('## Assumed prices (placeholders)');
  out();
  out('| unit | price per 1,000,000 units | effective from | status |');
  out('|---|---:|---|---|');
  for (const unit of ['input_token', 'output_token', 'audio_second', 'ai_job']) {
    const e = price(unit);
    out(`| ${unit} | ${e.pricePerMillionUnits} ${e.currency} | ${e.effectiveFrom} | ASSUMED, not a vendor price |`);
  }
  out();
  out('## Assumed usage of one paid account per month');
  out();
  out('| feature | calls | per call | status |');
  out('|---|---:|---|---|');
  out(`| AI commands | ${p.commands.perMonth} | ${p.commands.inputTokens} input + ${p.commands.outputTokens} output tokens | ASSUMED |`);
  out(`| Voice | ${p.voice.perMonth} | ${p.voice.seconds} audio seconds | ASSUMED |`);
  out(`| Classification jobs | ${p.classification.perMonth} | ${p.classification.inputTokens} input + ${p.classification.outputTokens} output tokens | ASSUMED |`);
  out();
  out(`Per paid account per month: ${fmt(s.units.inputTokens)} input tokens, ${fmt(s.units.outputTokens)} output tokens, ${fmt(s.units.audioSeconds)} audio seconds, ${fmt(s.units.aiJobs)} AI jobs = **${fmtUsd(usd(s.perPaid))}** (computed from the assumptions above).`);
  out('Free accounts: no AI features, so no provider cost (assumption from the product rules, Execution Blueprint section 21).');
  out();
  out('## Monthly cost scenarios (ASSUMED)');
  out();
  out(`Base case: ${BASE_PAID_SHARE * 100}% of accounts are paid. The other rows are sensitivity. "Demand" is what the assumed usage would cost; "capped" is the most the global limits allow.`);
  out();
  out('| accounts | paid share | paid accounts | demand per month | capped by global limits | exceeds global cap |');
  out('|---:|---:|---:|---:|---:|---|');
  for (const r of s.rows) {
    out(`| ${fmt(r.accounts)} | ${r.share * 100}%${r.share === BASE_PAID_SHARE ? ' (base)' : ''} | ${fmt(r.paid)} | ${fmtUsd(usd(r.demandMicros))} | ${fmtUsd(usd(r.cappedMicros))} | ${r.exceedsGlobalCap ? 'yes' : 'no'} |`);
  }
  out();
  out('## What the limits bound (ASSUMED defaults, not approved quotas)');
  out();
  const l = DEFAULT_USAGE_LIMITS;
  out(`- Per owner per UTC day: ${fmt(l.owner.aiJobsPerDay)} AI jobs, ${fmt(l.owner.tokensPerDay)} tokens, ${fmt(l.owner.audioSecondsPerDay)} audio seconds. Worst case one paid account at its quota every day for 30 days: ${fmtUsd(usd(s.ceilings.perPaidAccount))}.`);
  out(`- Global per UTC day: ${fmt(l.global.aiJobsPerDay)} AI jobs, ${fmt(l.global.tokensPerDay)} tokens, ${fmt(l.global.audioSecondsPerDay)} audio seconds. Worst case for the whole system over 30 days: ${fmtUsd(usd(s.ceilings.global))}, whatever the number of accounts.`);
  out(`- Provider spike protection: more than ${fmt(l.spike.callsPerWindow)} provider calls, or more than ${fmtUsd(usd(l.spike.costMicrosPerWindow))} recorded cost, inside ${l.spike.windowSeconds} s stops new provider calls for ${l.spike.cooldownSeconds} s.`);
  out(`- Daily spend alert threshold: ${fmtUsd(usd(l.spendAlertMicrosPerDay))} (assumed cost).`);
  out('- The global limit is a ceiling for protection, not a plan. A row marked "exceeds global cap" means the global limits would have to be raised (an owner decision with real prices) or users would be refused or queued.');
  out(`- Token ceilings use a blended price of ${s.ceilings.blendedTokenMicros.toFixed(3)} micro-USD per token from the assumed input/output mix.`);
  out();
  out('## What is measured');
  out();
  out('Nothing in this report. Measured values (overhead of the limits module on a local PostgreSQL container) are in `overhead-measurement.json`; they say nothing about provider prices or real usage.');
  out();
  return lines.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = renderReport();
  process.stdout.write(report + '\n');
  if (!process.argv.includes('--stdout')) {
    const target = fileURLToPath(new URL('../../docs/evidence/dc048/cost-model.md', import.meta.url));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, report + '\n');
  }
}
