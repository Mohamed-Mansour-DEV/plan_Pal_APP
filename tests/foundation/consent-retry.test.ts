/**
 * DC-041 review round 1: consent is read right before EVERY provider attempt on the command route,
 * the automatic retry after a 503 included. Without a database: the store is stubbed, the gate is scripted.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../apps/api/src/modules/commands/store.js', () => ({
  loadCommandContext: async () => ({ timezone: 'UTC', scheduleVersion: 1, tasks: [] }),
  insertDraft: async () => { throw new Error('no draft may be saved in these tests'); },
}));

const { createApp } = await import('../../apps/api/src/app.js');
import type { DatabaseDependency } from '../../apps/api/src/database.js';
import type { ConsentGate } from '../../apps/api/src/modules/consent/consent.js';
import type { TranscriptionProvider } from '../../apps/api/src/modules/transcription/provider.js';
import { multipart, wav } from '../fixtures/security/audio.js';
import type { InterpreterProvider } from '../../apps/api/src/modules/commands/provider.js';

const PAID = '11111111-1111-4111-8111-111111111111';
const identity = { async verify() { return { ownerId: PAID, sessionId: 's' }; } };
const database: DatabaseDependency = { async ping() {}, async close() {}, async transaction(fn) { return fn({} as never); } };
/** Answers from a script, one answer per consent read; after the script, the last answer repeats. */
const scripted = (answers: boolean[]): ConsentGate & { reads: number } => ({
  reads: 0,
  async allowsAiSharing() { const i = Math.min(this.reads, answers.length - 1); this.reads++; return answers[i]!; },
});
const provider = (): InterpreterProvider & { calls: number } => ({ calls: 0, async interpret() { this.calls++; return { kind: 'error', httpStatus: 503, message: 'unavailable' } as never; } });
const apps: Array<{ close(): Promise<unknown> }> = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });
async function send(consent: ConsentGate, interpreter: InterpreterProvider) {
  const app = createApp({ database, identity, consent, commands: { provider: interpreter, model: 'm', allowedOwners: new Set([PAID]) } });
  apps.push(app);
  return app.inject({ method: 'POST', url: '/api/v1/commands/interpret', payload: { text: 'Add buy milk tomorrow' }, headers: { authorization: 'Bearer t' } });
}

describe('DC-041 consent before every provider attempt (commands)', () => {
  it('control: with consent kept, a 503 is retried once', async () => {
    const interpreter = provider();
    const response = await send(scripted([true]), interpreter);
    expect(interpreter.calls).toBe(2);
    expect(response.statusCode).toBe(503);
  });

  it('consent revoked between the first attempt and the retry: the retry sends nothing', async () => {
    const interpreter = provider();
    const consent = scripted([true, true, false]); // route start, attempt 1, attempt 2
    const response = await send(consent, interpreter);
    expect(interpreter.calls).toBe(1);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('CONSENT_REQUIRED');
    // The first attempt was already sent, so the message must not claim that nothing was sent.
    expect(response.json().error.message).toContain('An earlier attempt had already been sent');
    expect(response.json().error.message).not.toContain('Nothing was sent');
  });

  it('consent revoked right after the first check: not even the first attempt is sent', async () => {
    const interpreter = provider();
    const response = await send(scripted([true, false]), interpreter);
    expect(interpreter.calls).toBe(0);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('CONSENT_REQUIRED');
    expect(response.json().error.message).toContain('Nothing was sent');
  });
});

describe('DC-041 consent before the provider attempt (voice; one attempt only)', () => {
  it('a failing recording is not retried, and revoked consent right after the upload check sends nothing', async () => {
    const transcriber: TranscriptionProvider & { calls: number } = { calls: 0, async transcribe() { this.calls++; return { kind: 'error', httpStatus: 503, message: 'x' } as never; } };
    const app = createApp({ database, identity, consent: scripted([true, false]), transcription: { provider: transcriber, model: 'm', allowedOwners: new Set([PAID]) } });
    apps.push(app);
    const form = await multipart([{ name: 'audio', bytes: wav(1) }]);
    const response = await app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: form.payload, headers: { ...form.headers, authorization: 'Bearer t' } });
    expect(transcriber.calls).toBe(0);
    expect(response.json().error.code).toBe('CONSENT_REQUIRED');
    const retried = createApp({ database, identity, consent: scripted([true]), transcription: { provider: transcriber, model: 'm', allowedOwners: new Set([PAID]) } });
    apps.push(retried);
    const form2 = await multipart([{ name: 'audio', bytes: wav(1) }]);
    await retried.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: form2.payload, headers: { ...form2.headers, authorization: 'Bearer t' } });
    expect(transcriber.calls).toBe(1); // a 503 is not retried for voice
  });
});
