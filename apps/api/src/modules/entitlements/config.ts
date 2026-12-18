import { ConfigurationError } from '../../config.js';
import { PLATFORMS, type Platform, type Tier } from './lifecycle.js';
import { productKey, type ProductMap } from './service.js';

const TIERS: readonly Tier[] = ['pro', 'pro_plus'];

/** DC-056 server setting: entitlements are checked for paid features only when ENTITLEMENTS_ENABLED=true. */
export function entitlementsEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  const value = (env.ENTITLEMENTS_ENABLED ?? '').trim().toLowerCase();
  if (value === '' || value === 'false') return false;
  if (value !== 'true') throw new ConfigurationError(['ENTITLEMENTS_ENABLED']);
  return true;
}

/**
 * STORE_PRODUCTS: comma-separated `platform:product_id=tier`, for example
 * `apple:planpal.pro.monthly=pro,google:planpal.pro.monthly=pro`. A product that is not listed grants nothing.
 * The product ids come from the owner's store configuration (DC-055 blocks on them); none is built in.
 * A bad entry stops startup and names the variable only, never the value.
 */
export function readProductMap(env: Readonly<Record<string, string | undefined>>): ProductMap {
  const map = new Map<string, Tier>();
  const raw = (env.STORE_PRODUCTS ?? '').trim();
  if (!raw) return map;
  for (const entry of raw.split(',').map((item) => item.trim()).filter(Boolean)) {
    const match = /^(apple|google):([A-Za-z0-9._:-]{1,150})=(pro|pro_plus)$/.exec(entry);
    if (!match || !PLATFORMS.includes(match[1] as Platform) || !TIERS.includes(match[3] as Tier)) throw new ConfigurationError(['STORE_PRODUCTS']);
    map.set(productKey(match[1] as Platform, match[2]!), match[3] as Tier);
  }
  return map;
}

/**
 * The signed TEST store adapter accepts any proof signed with one shared secret, so it must never run where real
 * users pay. It is allowed only when PLANPAL_ENV is explicitly `local` or `test` and NODE_ENV is not `production`.
 * An unset or any other environment name (staging, production, a typo) refuses: fail closed. Names the variable only.
 */
export function assertTestAdapterAllowed(env: Readonly<Record<string, string | undefined>>): void {
  const name = (env.PLANPAL_ENV ?? '').trim().toLowerCase();
  if (!['local', 'test'].includes(name) || (env.NODE_ENV ?? '').trim().toLowerCase() === 'production') throw new ConfigurationError(['STORE_TEST_ADAPTER_SECRET']);
}
