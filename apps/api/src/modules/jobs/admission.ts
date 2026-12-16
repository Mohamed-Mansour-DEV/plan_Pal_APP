/**
 * DC-045: who may have AI work queued. The same rules are checked again by the
 * worker before a provider call, because they can change while a job waits.
 */
import type { Client } from '../domain/http.js';
import type { ClassificationJobsConfig } from './config.js';

export type Refusal = 'disabled' | 'not_funded' | 'no_consent' | 'account_deletion';

/**
 * Consent is read from the DC-002 `consents` table. DC-041 adds the endpoints
 * that grant it and a disclosure-version check; wire that gate in here.
 */
export async function refusalFor(client: Client, owner: string, config: ClassificationJobsConfig | undefined): Promise<Refusal | null> {
  if (!config) return 'disabled';
  if (!config.allowedOwners.has(owner.toLowerCase())) return 'not_funded';
  const { rows } = await client.query<{ consent: boolean; deleting: boolean }>(`
    SELECT EXISTS(SELECT 1 FROM consents WHERE owner_id=$1 AND ai_sharing AND revoked_at IS NULL) AS consent,
      EXISTS(SELECT 1 FROM account_deletion_receipts WHERE owner_id=$1 AND state IN ('requested','processing')) AS deleting`, [owner]);
  if (rows[0]!.deleting) return 'account_deletion';
  return rows[0]!.consent ? null : 'no_consent';
}
