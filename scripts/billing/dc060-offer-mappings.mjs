import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const mappingsPath = path.join(root, 'config/store-offer-mappings.v1.json');
const planPath = path.join(root, 'config/store-offer-plan.v1.json');

const KEYS = ['platform', 'productKey', 'targetPercent', 'territory', 'mechanism', 'storeProductId', 'offerRef', 'regularPriceMinor', 'offerPriceMinor', 'currency', 'eligibleStates', 'sandboxVerifiedAt', 'sandboxEvidence'];
const MECHANISM = { apple: 'apple_promotional_offer', google: 'google_play_offer' };
/** How far the store discount may be from the tier (store price points). Keep equal to the CHECK in migration 012. */
export const MAX_PERCENT_DRIFT = 2;

/**
 * Validates the verified-offer file against the DC-055 plan and reports, per platform and territory, whether the
 * campaign is open. It writes nothing. A platform and territory is open only when every one of the products x tiers
 * cells has a verified offer: a missing tier is reported, never skipped.
 */
export function validateMappings(plan, file) {
  const problems = [];
  const mappings = Array.isArray(file?.mappings) ? file.mappings : [];
  if (file?.schemaVersion !== 1) problems.push('schemaVersion must be 1');
  if (!Array.isArray(file?.mappings)) problems.push('mappings must be a list');
  const products = plan.referralPolicy.subscriptionProducts;
  const tiers = plan.referralPolicy.discountPercentByTier;
  const states = plan.subscriberStates.map(s => s.key);
  const seen = new Set();
  mappings.forEach((m, i) => {
    const at = `mappings[${i}]`;
    const extra = Object.keys(m).filter(k => !KEYS.includes(k));
    if (extra.length) problems.push(`${at}: unknown field(s) ${extra.join(', ')} (no keys or tokens belong here)`);
    for (const k of KEYS) if (m[k] === undefined || m[k] === null || m[k] === '') problems.push(`${at}: ${k} is required`);
    if (!['apple', 'google'].includes(m.platform)) problems.push(`${at}: platform must be apple or google`);
    else if (m.mechanism !== MECHANISM[m.platform]) problems.push(`${at}: ${m.platform} supports only ${MECHANISM[m.platform]} (Apple offer codes need a code pool that is not built)`);
    if (!products.includes(m.productKey)) problems.push(`${at}: productKey must be one of ${products.join(', ')}`);
    if (!tiers.includes(m.targetPercent)) problems.push(`${at}: targetPercent must be one of the eleven approved tiers`);
    if (!/^[A-Z]{2,3}$/.test(m.territory ?? '')) problems.push(`${at}: territory must be an upper-case country code`);
    if (!/^[A-Z]{3}$/.test(m.currency ?? '')) problems.push(`${at}: currency must be an ISO 4217 code`);
    if (!Number.isInteger(m.regularPriceMinor) || m.regularPriceMinor <= 0) problems.push(`${at}: regularPriceMinor must be a positive integer`);
    if (!Number.isInteger(m.offerPriceMinor) || m.offerPriceMinor < 0 || m.offerPriceMinor >= m.regularPriceMinor) problems.push(`${at}: offerPriceMinor must be a non-negative integer below the regular price`);
    else if (Number.isInteger(m.regularPriceMinor) && Number.isInteger(m.targetPercent)) {
      // Same rule as the database: store price points may move the discount by at most 2 points from the tier.
      const effective = Math.floor((100 * (m.regularPriceMinor - m.offerPriceMinor) + Math.floor(m.regularPriceMinor / 2)) / m.regularPriceMinor);
      if (Math.abs(effective - m.targetPercent) > MAX_PERCENT_DRIFT) problems.push(`${at}: the offer gives ${effective}% off for the ${m.targetPercent}% tier (more than ${MAX_PERCENT_DRIFT} points apart; check the store price)`);
    }
    if (!Array.isArray(m.eligibleStates) || m.eligibleStates.length === 0 || m.eligibleStates.some(s => !states.includes(s))) problems.push(`${at}: eligibleStates must be a non-empty subset of ${states.join(', ')}`);
    if (Number.isNaN(Date.parse(m.sandboxVerifiedAt))) problems.push(`${at}: sandboxVerifiedAt must be a date`);
    if (typeof m.sandboxEvidence !== 'string' || m.sandboxEvidence.length < 8 || m.sandboxEvidence.length > 200) problems.push(`${at}: sandboxEvidence must be an evidence id of 8 to 200 characters`);
    const key = [m.platform, m.productKey, m.targetPercent, m.territory].join('|');
    if (seen.has(key)) problems.push(`${at}: duplicate offer ${key}`);
    seen.add(key);
  });
  const required = products.length * tiers.length;
  const cells = new Map();
  for (const m of mappings) cells.set(`${m.platform}|${m.territory}`, (cells.get(`${m.platform}|${m.territory}`) ?? new Set()).add(`${m.productKey}|${m.targetPercent}`));
  const readiness = [];
  for (const platform of ['apple', 'google']) {
    const territories = [...new Set(mappings.filter(m => m.platform === platform).map(m => m.territory))];
    if (territories.length === 0) readiness.push({ platform, territory: '(none)', status: 'blocked', present: 0, required, missing: ['no verified offer at all'] });
    for (const territory of territories) {
      const have = cells.get(`${platform}|${territory}`) ?? new Set();
      const missing = products.flatMap(p => tiers.map(t => `${p}@${t}%`)).filter(label => { const [p, t] = label.split('@'); return !have.has(`${p}|${parseInt(t, 10)}`); });
      readiness.push({ platform, territory, status: missing.length === 0 && problems.length === 0 ? 'open' : 'blocked', present: have.size, required, missing });
    }
  }
  return { problems, readiness, mappings };
}

async function load(mappings) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    for (const m of mappings) {
      await client.query(`INSERT INTO referral_offer_mappings(platform, product_key, target_percent, territory, mechanism, store_product_id, offer_ref, regular_price_minor, offer_price_minor, currency, duration_iso, eligible_states, sandbox_verified_at, sandbox_evidence)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'P1M',$11,$12,$13)
        ON CONFLICT (platform, product_key, target_percent, territory) DO UPDATE SET mechanism = EXCLUDED.mechanism, store_product_id = EXCLUDED.store_product_id, offer_ref = EXCLUDED.offer_ref,
          regular_price_minor = EXCLUDED.regular_price_minor, offer_price_minor = EXCLUDED.offer_price_minor, currency = EXCLUDED.currency, eligible_states = EXCLUDED.eligible_states,
          sandbox_verified_at = EXCLUDED.sandbox_verified_at, sandbox_evidence = EXCLUDED.sandbox_evidence, recorded_at = now()`,
        [m.platform, m.productKey, m.targetPercent, m.territory, m.mechanism, m.storeProductId, m.offerRef, m.regularPriceMinor, m.offerPriceMinor, m.currency, m.eligibleStates, m.sandboxVerifiedAt, m.sandboxEvidence]);
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { await client.end(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateMappings(JSON.parse(fs.readFileSync(planPath, 'utf8')), JSON.parse(fs.readFileSync(mappingsPath, 'utf8')));
  for (const problem of result.problems) process.stdout.write(`PROBLEM ${problem}\n`);
  for (const r of result.readiness) process.stdout.write(`${r.platform} ${r.territory}: ${r.status.toUpperCase()} (${r.present}/${r.required} verified offers)${r.missing.length && r.present ? `; missing ${r.missing.join(', ')}` : ''}\n`);
  if (result.problems.length) process.exit(1);
  if (process.argv.includes('--load')) {
    if (!process.env.DATABASE_URL) { process.stderr.write('DATABASE_URL is required for --load\n'); process.exit(1); }
    await load(result.mappings);
    process.stdout.write(`Loaded ${result.mappings.length} verified offer(s). The database decides per platform and territory whether the campaign is open.\n`);
  }
}
