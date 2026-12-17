/** DC-020 calls to POST /api/v1/transcriptions. The provider key never reaches the browser. */
import { ApiError, type AccountSession } from '../identity/session';

export type Availability = 'ready' | 'off' | 'paid' | 'consent' | 'offline' | 'error';

/**
 * Ask the server whether voice can be used, WITHOUT asking for the microphone:
 * an upload with no recording is refused for the first rule that fails.
 * 503 = voice is switched off, 429 = this account has no funded voice (Free),
 * 422 CONSENT_REQUIRED = AI processing is off (DC-041; nothing is read or sent), other 422 = ready.
 */
export async function checkAvailability(account: AccountSession): Promise<Availability> {
  try {
    await account.request('/api/v1/transcriptions', { method: 'POST', body: new FormData() });
    return 'error'; // an empty upload must never succeed
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 422) return error.code === 'CONSENT_REQUIRED' ? 'consent' : 'ready';
      if (error.status === 503) return 'off';
      if (error.status === 429 && error.code === 'QUOTA_EXHAUSTED') return 'paid';
      return 'error';
    }
    return error instanceof TypeError ? 'offline' : 'error';
  }
}

export type UploadFailure = { kind: 'offline' | 'unavailable' | 'busy' | 'paid' | 'consent' | 'invalid' | 'error'; message: string; retry: boolean };

/** Send one recording. `signal` lets Cancel abort the upload (the page then ignores any late answer). */
export async function transcribe(account: AccountSession, recording: Blob, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append('audio', recording, 'speech.wav');
  const body = await account.request('/api/v1/transcriptions', { method: 'POST', body: form, ...(signal ? { signal } : {}) });
  const text = typeof body === 'object' && body !== null && 'text' in body ? (body as { text: unknown }).text : undefined;
  if (typeof text !== 'string') throw new Error('Unexpected transcription response.');
  return text;
}

export function uploadFailure(error: unknown): UploadFailure {
  if (error instanceof TypeError) return { kind: 'offline', retry: true, message: 'You appear to be offline, so the recording was not sent. It is kept on this page only until you retry or discard it.' };
  if (error instanceof ApiError) {
    if (error.status === 503) return { kind: 'unavailable', retry: true, message: error.detail ?? 'Transcription is unavailable right now. Try again, or add the task by typing.' };
    if (error.status === 429 && error.code === 'QUOTA_EXHAUSTED') return { kind: 'paid', retry: false, message: error.detail ?? 'Voice capture is part of paid plans.' };
    if (error.status === 429) return { kind: 'busy', retry: true, message: error.detail ?? 'A recording is already being transcribed. Wait a moment and retry.' };
    if (error.status === 422 && error.code === 'CONSENT_REQUIRED') return { kind: 'consent', retry: false, message: error.detail ?? 'AI processing is off, so the recording was not used.' };
    if (error.status === 422) return { kind: 'invalid', retry: false, message: error.detail ?? 'The recording could not be used. Record again.' };
  }
  return { kind: 'error', retry: true, message: 'Transcription failed. Try again, or add the task by typing.' };
}
