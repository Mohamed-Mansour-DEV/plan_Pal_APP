import { ConfigurationError } from '../../config.js';
import { entitlementsEnabled } from '../entitlements/config.js';

/**
 * DC-020 server setting. Transcription is a paid, provider-backed capability
 * (Section 21) and stays OFF unless explicitly enabled. Owners listed in
 * TRANSCRIPTION_ALLOWED_OWNERS (funded test accounts) may use it, and so may owners whose verified store
 * subscription grants voice (DC-056, ENTITLEMENTS_ENABLED=true; then the list may be empty). AI consent (DC-041) still applies.
 */
export type TranscriptionConfig = Readonly<{ apiKey: string; model: string; allowedOwners: ReadonlySet<string> }>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function transcriptionConfig(env: Readonly<Record<string, string | undefined>>): TranscriptionConfig | undefined {
  const enabled = (env.TRANSCRIPTION_ENABLED ?? '').trim().toLowerCase();
  if (enabled === '' || enabled === 'false') return undefined;
  const errors: string[] = [];
  if (enabled !== 'true') errors.push('TRANSCRIPTION_ENABLED');
  const apiKey = env.OPENAI_API_KEY?.trim() ?? '';
  const model = env.OPENAI_TRANSCRIPTION_MODEL_ID?.trim() ?? '';
  if (!apiKey) errors.push('OPENAI_API_KEY');
  if (!model || !/^[A-Za-z0-9._:-]{1,100}$/.test(model)) errors.push('OPENAI_TRANSCRIPTION_MODEL_ID');
  const owners = (env.TRANSCRIPTION_ALLOWED_OWNERS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  if ((owners.length === 0 && !entitlementsEnabled(env)) || owners.some((owner) => !uuid.test(owner))) errors.push('TRANSCRIPTION_ALLOWED_OWNERS');
  // Names only: never echo a key, model or owner value.
  if (errors.length) throw new ConfigurationError(errors);
  return Object.freeze({ apiKey, model, allowedOwners: new Set(owners.map((owner) => owner.toLowerCase())) });
}
