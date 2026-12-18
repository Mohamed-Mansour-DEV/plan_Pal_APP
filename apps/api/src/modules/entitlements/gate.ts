import type { Capability } from './lifecycle.js';
import type { EntitlementGate } from './service.js';

/**
 * DC-056 hook for paid-feature gates (DC-021 commands, DC-020 voice, DC-045 classification).
 * An owner may use a paid feature if they are on the funded-test-account allow-list (the pre-entitlement
 * switch, still honored) OR a verified store subscription grants the capability right now.
 * Without a gate, only the allow-list applies, which is the behavior before DC-056.
 */
export async function mayUsePaidFeature(allowed: ReadonlySet<string>, gate: EntitlementGate | undefined, owner: string, capability: Capability): Promise<boolean> {
  const id = owner.toLowerCase();
  if (allowed.has(id)) return true;
  return gate ? gate.allows(id, capability) : false;
}
