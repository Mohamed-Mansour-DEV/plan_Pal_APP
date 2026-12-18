/**
 * DC-041: explicit, revocable AI-sharing consent (DC-002 operations `getConsent` and `patchConsent`).
 *
 *   GET   /api/v1/consents  -> the owner's consent; an owner who never chose gets ai_sharing=false (nothing is written)
 *   PATCH /api/v1/consents  -> { expected_version, ai_sharing, document_version }
 *
 * Granting needs the CURRENT disclosure version (the text the user saw). A grant recorded for an older
 * disclosure no longer allows transmission: the user must review the new text and agree again.
 * Revoking always works, whatever version the client shows, and cancels the owner's queued AI jobs
 * (classification, transcription). Planning is deterministic and is never cancelled here.
 *
 * Enforcement (ConsentGate) runs on the server before every provider transmission:
 *   - POST /api/v1/transcriptions   (DC-020 voice)       before the upload is read, and again just before the provider call
 *   - POST /api/v1/commands/interpret (DC-021 commands)  before the body is checked, and again just before the provider call
 *   - DC-009 classification adapter (createAdapterFromEnv) before each provider call
 * After a provider answers, consent is read once more: if it was revoked meanwhile, the result is discarded
 * and nothing is saved. Manual paths (tasks, lists, planning, profile) never consult consent.
 */
import type { FastifyInstance } from 'fastify';
import type { DatabaseDependency } from '../../database.js';
import { checkVersion, DomainError, lockProfile, route, type Client } from '../domain/http.js';

/** Version of the AI-sharing disclosure shown by the web and native apps. Change it with the text. */
export const AI_SHARING_DOCUMENT_VERSION = 'ai-sharing-2026-12-v1';

export interface ConsentGate {
  /** True only if the owner has a current, unrevoked grant for AI_SHARING_DOCUMENT_VERSION. */
  allowsAiSharing(ownerId: string): Promise<boolean>;
}

export type Consent = {
  owner_id: string; version: number; ai_sharing: boolean; document_version: string;
  granted_at: string | null; revoked_at: string | null;
};
type Row = { owner_id: string; version: string; ai_sharing: boolean; document_version: string; granted_at: Date | null; revoked_at: Date | null };
type Patch = { expected_version: number; ai_sharing: boolean; document_version: string };

export const consentRequired = (message: string) => new DomainError(422, 'CONSENT_REQUIRED', message);
export const REVOKED_DURING_REQUEST = 'AI processing was turned off while this request was in progress. '
  + 'It had already been sent, so its result was discarded and nothing was saved.';

export const REVOKED_BEFORE_SEND = 'AI processing was turned off before this request could be sent. Nothing was sent and nothing was saved.';
/** A retry after a failed first attempt: that first attempt was already sent, so "nothing was sent" would be wrong. */
export const REVOKED_BEFORE_RETRY = 'AI processing was turned off before this request could be tried again. '
  + 'An earlier attempt had already been sent, so nothing more was sent and nothing was saved.';

/** Reads the stored consent. Any database failure refuses the transmission (fail closed). */
export function databaseConsentGate(database: DatabaseDependency): ConsentGate {
  return {
    async allowsAiSharing(ownerId) {
      if (!database.transaction) throw new DomainError(503, 'PROVIDER_UNAVAILABLE', 'Data service is unavailable.');
      return database.transaction(async (client) => {
        const { rows } = await client.query<{ allowed: boolean }>(
          'SELECT (ai_sharing AND document_version = $2) AS allowed FROM consents WHERE owner_id = $1',
          [ownerId, AI_SHARING_DOCUMENT_VERSION]);
        return rows[0]?.allowed === true;
      });
    },
  };
}

/** Throws 422 CONSENT_REQUIRED unless the owner currently allows AI sharing. */
export async function requireAiConsent(gate: ConsentGate, ownerId: string, message: string) {
  if (!(await gate.allowsAiSharing(ownerId.toLowerCase()))) throw consentRequired(message);
}

function present(row: Row): Consent {
  return {
    owner_id: row.owner_id, version: Number(row.version), ai_sharing: row.ai_sharing, document_version: row.document_version,
    granted_at: row.granted_at ? row.granted_at.toISOString() : null,
    revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
  };
}

const COLUMNS = 'owner_id, version, ai_sharing, document_version, granted_at, revoked_at';

async function readConsent(client: Client, owner: string): Promise<Consent> {
  const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM consents WHERE owner_id = $1`, [owner]);
  return rows[0] ? present(rows[0]) : {
    owner_id: owner, version: 1, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION, granted_at: null, revoked_at: null,
  };
}

export function registerConsents(app: FastifyInstance, database: DatabaseDependency) {
  route(app, database, 'GET', '/consents', 'getConsent', 200, async (client, owner) => readConsent(client, owner));
  route(app, database, 'PATCH', '/consents', 'patchConsent', 200, async (client, owner, request) => {
    const patch = request.body as Patch;
    await lockProfile(client, owner);
    await client.query('INSERT INTO consents(owner_id, document_version) VALUES ($1, $2) ON CONFLICT DO NOTHING', [owner, AI_SHARING_DOCUMENT_VERSION]);
    const { rows } = await client.query<Row>(`SELECT ${COLUMNS} FROM consents WHERE owner_id = $1 FOR UPDATE`, [owner]);
    const current = rows[0]!;
    checkVersion(current.version, patch.expected_version);
    if (patch.ai_sharing) {
      // A grant is only valid for the disclosure text the server currently ships.
      if (patch.document_version !== AI_SHARING_DOCUMENT_VERSION) {
        throw new DomainError(422, 'VALIDATION_ERROR', 'The AI processing notice has changed. Review the current notice, then turn AI processing on again.');
      }
      if (current.ai_sharing && current.document_version === AI_SHARING_DOCUMENT_VERSION) return present(current);
      const updated = await client.query<Row>(`
        UPDATE consents SET ai_sharing = true, document_version = $2, granted_at = now(), revoked_at = NULL, version = version + 1
        WHERE owner_id = $1 RETURNING ${COLUMNS}`, [owner, AI_SHARING_DOCUMENT_VERSION]);
      return present(updated.rows[0]!);
    }
    if (!current.ai_sharing) return present(current);
    // Revoke: keep which notice was agreed to and when; stop new work and cancel queued AI jobs.
    const updated = await client.query<Row>(`
      UPDATE consents SET ai_sharing = false, revoked_at = now(), version = version + 1
      WHERE owner_id = $1 RETURNING ${COLUMNS}`, [owner]);
    await client.query(`
      UPDATE jobs SET state = 'cancelled', version = version + 1, updated_at = now()
      WHERE owner_id = $1 AND state = 'queued' AND kind IN ('classification', 'transcription')`, [owner]);
    return present(updated.rows[0]!);
  });
}

