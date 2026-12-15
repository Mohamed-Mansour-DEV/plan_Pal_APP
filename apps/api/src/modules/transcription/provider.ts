/**
 * DC-020 transcription provider boundary. The route only sees this interface;
 * tests use a fake, production uses the OpenAI audio transcription endpoint.
 * The API key stays on the server: the browser never talks to the provider.
 */
import { APIConnectionTimeoutError, APIError, APIUserAbortError, toFile } from 'openai';
import type OpenAI from 'openai';

export interface TranscriptionRequest { audio: Buffer; model: string; timeoutMs: number }
export type TranscriptionOutcome =
  | { kind: 'text'; text: string }
  | { kind: 'timeout' }
  | { kind: 'error'; httpStatus: number | null };

export interface TranscriptionProvider { transcribe(request: TranscriptionRequest): Promise<TranscriptionOutcome> }

export type AudioClient = Pick<OpenAI, 'audio'>;

export function createOpenAITranscriber(client: AudioClient): TranscriptionProvider {
  return {
    async transcribe({ audio, model, timeoutMs }) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const file = await toFile(audio, 'speech.wav', { type: 'audio/wav' });
        const result = await client.audio.transcriptions.create({ file, model, response_format: 'json' },
          { signal: controller.signal, timeout: timeoutMs, maxRetries: 0 }); // no unbudgeted retries (Section 20.2)
        return { kind: 'text', text: typeof result.text === 'string' ? result.text : '' };
      } catch (error) {
        if (error instanceof APIConnectionTimeoutError || error instanceof APIUserAbortError || controller.signal.aborted) return { kind: 'timeout' };
        if (error instanceof APIError) return { kind: 'error', httpStatus: typeof error.status === 'number' ? error.status : null };
        return { kind: 'error', httpStatus: null };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
