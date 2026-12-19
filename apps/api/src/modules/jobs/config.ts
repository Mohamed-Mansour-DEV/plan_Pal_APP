import { ConfigurationError } from '../../config.js';
import { entitlementsEnabled } from '../entitlements/config.js';

/**
 * DC-045 server setting. Automatic classification is a paid capability and stays
 * OFF unless enabled. Owners in CLASSIFICATION_ALLOWED_OWNERS (funded test accounts) may queue or run a job,
 * and so may owners whose verified store subscription grants AI when ENTITLEMENTS_ENABLED=true (DC-056; then the
 * list may be empty). The API and the worker must be given the same values.
 */
export type ClassificationJobsConfig = Readonly<{ allowedOwners: ReadonlySet<string>; /** DC-056: a verified subscription that grants AI also admits the owner. */ paidEntitlements?: boolean }>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function classificationJobsConfig(env: Readonly<Record<string, string | undefined>>): ClassificationJobsConfig | undefined {
  const enabled = (env.CLASSIFICATION_ENABLED ?? '').trim().toLowerCase();
  if (enabled === '' || enabled === 'false') return undefined;
  const errors: string[] = [];
  if (enabled !== 'true') errors.push('CLASSIFICATION_ENABLED');
  const owners = (env.CLASSIFICATION_ALLOWED_OWNERS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const paidEntitlements = entitlementsEnabled(env);
  if ((owners.length === 0 && !paidEntitlements) || owners.some((owner) => !uuid.test(owner))) errors.push('CLASSIFICATION_ALLOWED_OWNERS');
  if (errors.length) throw new ConfigurationError(errors); // names only, never values
  return Object.freeze({ allowedOwners: new Set(owners.map((owner) => owner.toLowerCase())), paidEntitlements });
}
