/** DC-041 calls to GET/PATCH /api/v1/consents. */
import { ApiError, type AccountSession } from '../identity/session';
import { AI_SHARING_DOCUMENT_VERSION } from './disclosure';

export type Consent = {
  owner_id: string; version: number; ai_sharing: boolean; document_version: string;
  granted_at: string | null; revoked_at: string | null;
};

/** True only for a grant of the notice this app shows; an older grant must be renewed. */
export const allowsAiSharing = (consent: Consent | undefined) =>
  Boolean(consent?.ai_sharing && consent.document_version === AI_SHARING_DOCUMENT_VERSION);

export const isConsentRequired = (error: unknown) => error instanceof ApiError && error.code === 'CONSENT_REQUIRED';

export function readConsent(account: AccountSession) {
  return account.request('/api/v1/consents') as Promise<Consent>;
}

export function writeConsent(account: AccountSession, current: Consent, aiSharing: boolean) {
  return account.request('/api/v1/consents', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expected_version: current.version, ai_sharing: aiSharing, document_version: AI_SHARING_DOCUMENT_VERSION }),
  }) as Promise<Consent>;
}
