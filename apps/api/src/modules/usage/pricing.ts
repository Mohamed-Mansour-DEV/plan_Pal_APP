/**
 * DC-048: dated pricing inputs.
 *
 * EVERY VALUE BELOW IS AN ASSUMED PLACEHOLDER. None of it is a quoted vendor price. It exists so metering,
 * the spend alert and the cost model all read one dated, versioned table. The owner must replace it with
 * the provider's current published prices (and the contract currency) before any figure is used for a
 * decision. To change a price: add a NEW entry with a later `effectiveFrom` and a new `version`; never edit
 * an entry that already priced stored usage rows, because rows keep the version that priced them.
 */
export type PriceUnit = 'ai_job' | 'input_token' | 'output_token' | 'audio_second';
export const PRICE_UNITS: readonly PriceUnit[] = ['ai_job', 'input_token', 'output_token', 'audio_second'];

export type PriceEntry = Readonly<{
  provider: string;
  /** Exact model id, or '*' for every model of the provider. */
  model: string;
  unit: PriceUnit;
  /** Currency units per ONE MILLION units (tokens, seconds or jobs). Equals micro-currency units per unit. */
  pricePerMillionUnits: number;
  currency: 'USD';
  /** First day (UTC, inclusive) the price applies. */
  effectiveFrom: string;
  /** Always says where the owner must confirm the value. */
  source: string;
}>;

export type PriceBook = Readonly<{ version: string; entries: readonly PriceEntry[] }>;

const ASSUMED = 'ASSUMED placeholder, not a vendor price. Owner: confirm against the provider price page and contract.';

export const PRICE_BOOK: PriceBook = Object.freeze({
  version: 'assumed-2026-12-01',
  entries: Object.freeze([
    { provider: 'openai', model: '*', unit: 'input_token', pricePerMillionUnits: 2.5, currency: 'USD', effectiveFrom: '2026-12-01', source: ASSUMED },
    { provider: 'openai', model: '*', unit: 'output_token', pricePerMillionUnits: 10, currency: 'USD', effectiveFrom: '2026-12-01', source: ASSUMED },
    // 100 micro-USD per second = 0.006 USD per minute of audio.
    { provider: 'openai', model: '*', unit: 'audio_second', pricePerMillionUnits: 100, currency: 'USD', effectiveFrom: '2026-12-01', source: ASSUMED },
    // No per-request fee is assumed.
    { provider: 'openai', model: '*', unit: 'ai_job', pricePerMillionUnits: 0, currency: 'USD', effectiveFrom: '2026-12-01', source: ASSUMED },
  ] satisfies PriceEntry[]),
});

/** The entry in force on `at` (an ISO date or date-time): newest `effectiveFrom` not after it; an exact model beats '*'. */
export function priceFor(provider: string, model: string, unit: PriceUnit, at: string, book: PriceBook = PRICE_BOOK): PriceEntry {
  const day = at.slice(0, 10);
  const candidates = book.entries.filter((entry) => entry.provider === provider && entry.unit === unit
    && (entry.model === model || entry.model === '*') && entry.effectiveFrom <= day);
  candidates.sort((a, b) => (b.effectiveFrom.localeCompare(a.effectiveFrom)) || (Number(b.model === model) - Number(a.model === model)));
  const found = candidates[0];
  if (!found) throw new Error(`No price for ${provider}/${unit} on ${day}`);
  return found;
}

/** Cost in micro-currency units for `quantity` units, rounded once. */
export function costMicros(entry: PriceEntry, quantity: number) {
  return Math.round(quantity * entry.pricePerMillionUnits);
}
