/**
 * DC-045: who may have AI work queued. The same rules are checked again by the
 * worker before a provider call, because they can change while a job waits.
 */
import type { Client } from '../domain/http.js';
import { AI_SHARING_DOCUMENT_VERSION } from '../consent/consent.js';
import type { ClassificationJobsConfig } from './config.js';
import { ownerHasCapability } from '../entitlements/service.js';

export type Refusal = 'disabled' | 'not_funded' | 'no_consent' | 'account_deletion';

/**
 * Consent is read from the `consents` table with the same rule as the DC-041 gate: a grant counts only for
 * the current disclosure version, so a grant for an older text no longer allows queued work.
 */
export async function refusalFor(client: Client, owner: string, config: ClassificationJobsConfig | undefined): Promise<Refusal | null> {
  if (!config) return 'disabled';
  // Funded test accounts, or (DC-056) a verified store subscription that grants AI right now. Read again by the worker.
  if (!config.allowedOwners.has(owner.toLowerCase()) && !(config.paidEntitlements && await ownerHasCapability(client, owner, 'ai'))) return 'not_funded';
  const { rows } = await client.query<{ consent: boolean; deleting: boolean }>(`
    SELECT EXISTS(SELECT 1 FROM consents WHERE owner_id=$1 AND ai_sharing AND revoked_at IS NULL AND document_version=$2) AS consent,
      EXISTS(SELECT 1 FROM account_deletion_receipts WHERE owner_id=$1 AND state IN ('requested','processing')) AS deleting`, [owner, AI_SHARING_DOCUMENT_VERSION]);
  if (rows[0]!.deleting) return 'account_deletion';
  return rows[0]!.consent ? null : 'no_consent';
}
