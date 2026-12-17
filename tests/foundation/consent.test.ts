/**
 * DC-041 without a database: where consent is enforced on the provider-backed routes, that a refusal
 * happens before anything is read or sent, that a failing consent lookup sends nothing, and that the
 * web, native and API notices share one version and one text.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import type { DatabaseDependency } from '../../apps/api/src/database.js';
import { withConsent, CLASSIFICATION_CONSENT_MESSAGE } from '../../apps/api/src/modules/classification/index.js';
import type { AdapterResult, ClassifyInput } from '../../apps/api/src/modules/classification/types.js';
import { AI_SHARING_DOCUMENT_VERSION, type ConsentGate } from '../../apps/api/src/modules/consent/consent.js';
import type { InterpreterProvider } from '../../apps/api/src/modules/commands/provider.js';
import type { TranscriptionProvider } from '../../apps/api/src/modules/transcription/provider.js';
import { MAX_UPLOAD_BYTES } from '../../apps/api/src/modules/transcription/wav.js';
import * as web from '../../apps/web/src/features/consent/disclosure.js';
import { multipart, wav } from '../fixtures/security/audio.js';

const PAID = '11111111-1111-4111-8111-111111111111';
const FREE = '22222222-2222-4222-8222-222222222222';
const identity = { async verify(token: string) {
  if (token === 'paid') return { ownerId: PAID, sessionId: 's-paid' };
  if (token === 'free') return { ownerId: FREE, sessionId: 's-free' };
  throw new Error('bad token');
} };
let touched = 0;
const database: DatabaseDependency = { async ping() {}, async close() {}, async transaction() { touched++; throw new Error('the database must not be reached'); } };
const interpreter: InterpreterProvider & { calls: number } = { calls: 0, async interpret() { this.calls++; return { kind: 'timeout' }; } };
const transcriber: TranscriptionProvider & { calls: number } = { calls: 0, async transcribe() { this.calls++; return { kind: 'text', text: 'Buy milk' }; } };
/** A consent lookup that records who was asked and answers `allowed`. */
const gate = (allowed: boolean | 'throws'): ConsentGate & { asked: string[] } => ({
  asked: [],
  async allowsAiSharing(owner) { this.asked.push(owner); if (allowed === 'throws') throw new Error('consent store down'); return allowed; },
});
const apps: Array<{ close(): Promise<unknown> }> = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); touched = 0; interpreter.calls = 0; transcriber.calls = 0; });
function build(consent: ConsentGate) {
  const app = createApp({ database, identity, consent,
    commands: { provider: interpreter, model: 'm', allowedOwners: new Set([PAID]) },
    transcription: { provider: transcriber, model: 'm', allowedOwners: new Set([PAID]) } });
  apps.push(app);
  return app;
}
const interpret = (app: ReturnType<typeof build>, token: string, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/v1/commands/interpret', payload: payload as object, headers: { authorization: `Bearer ${token}` } });
async function upload(app: ReturnType<typeof build>, token: string, bytes: Uint8Array<ArrayBuffer>) {
  const form = await multipart([{ name: 'audio', bytes }]);
  return app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: form.payload, headers: { ...form.headers, authorization: `Bearer ${token}` } });
}

describe('DC-041 consent enforcement before provider transmission', () => {
  it('refuses a command with 422 CONSENT_REQUIRED before the body is checked, the database read or the provider called', async () => {
    const consent = gate(false);
    const app = build(consent);
    for (const body of [{ text: 'Add buy milk tomorrow' }, { text: '' }, { nope: true }]) {
      const response = await interpret(app, 'paid', body);
      expect(response.statusCode).toBe(422);
      expect(response.json().error.code).toBe('CONSENT_REQUIRED');
    }
    expect(consent.asked).toEqual([PAID, PAID, PAID]);
    expect(interpreter.calls).toBe(0);
    expect(touched).toBe(0);
  });

  it('refuses a recording before it is read: even an oversized upload gets CONSENT_REQUIRED, and nothing is sent', async () => {
    const consent = gate(false);
    const app = build(consent);
    const normal = await upload(app, 'paid', wav(1));
    expect(normal.statusCode).toBe(422);
    expect(normal.json().error.code).toBe('CONSENT_REQUIRED');
    const oversized = await upload(app, 'paid', new Uint8Array(MAX_UPLOAD_BYTES + 1024));
    expect(oversized.json().error.code).toBe('CONSENT_REQUIRED');
    expect(transcriber.calls).toBe(0);
  });

  it('checks funding first: Free owners get QUOTA_EXHAUSTED without a consent lookup', async () => {
    const consent = gate(true);
    const app = build(consent);
    expect((await interpret(app, 'free', { text: 'Add buy milk' })).json().error.code).toBe('QUOTA_EXHAUSTED');
    expect((await upload(app, 'free', wav(1))).json().error.code).toBe('QUOTA_EXHAUSTED');
    expect(consent.asked).toEqual([]);
  });

  it('fails closed: a consent lookup that fails sends nothing', async () => {
    const app = build(gate('throws'));
    expect((await interpret(app, 'paid', { text: 'Add buy milk' })).statusCode).toBe(500);
    expect((await upload(app, 'paid', wav(1))).statusCode).toBe(500);
    expect(interpreter.calls + transcriber.calls).toBe(0);
  });

  it('with consent the recording reaches the provider; consent is read again just before the call and after it', async () => {
    const consent = gate(true);
    const app = build(consent);
    const response = await upload(app, 'paid', wav(1));
    expect(response.statusCode).toBe(200);
    expect(transcriber.calls).toBe(1);
    expect(consent.asked).toEqual([PAID, PAID, PAID]); // before the upload is read, before the call, after the call
  });

  it('the classification adapter asks for the task owner\'s consent and sends nothing without it', async () => {
    let sent = 0;
    const classify = withConsent(gate(false), async () => { sent++; return {} as AdapterResult; });
    const input = { task: { ownerId: PAID }, context: {}, now: new Date() } as unknown as ClassifyInput;
    await expect(classify(input)).rejects.toMatchObject({ status: 422, code: 'CONSENT_REQUIRED', message: CLASSIFICATION_CONSENT_MESSAGE });
    expect(sent).toBe(0);
    const allowed = gate(true);
    await withConsent(allowed, async () => { sent++; return {} as AdapterResult; })(input);
    expect(sent).toBe(1);
    expect(allowed.asked).toEqual([PAID]);
  });
});

describe('DC-041 one notice', () => {
  it('web, native and API use the same notice version and text', () => {
    expect(web.AI_SHARING_DOCUMENT_VERSION).toBe(AI_SHARING_DOCUMENT_VERSION);
    // The native file is compared as text: importing it here would load the Expo tsconfig, which the
    // root CI job does not install. Only the header comment may differ between the two files.
    const body = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/^\/\*\*[\s\S]*?\*\/\r?\n/, '');
    expect(body('../../apps/mobile/src/features/consent/disclosure.ts')).toBe(body('../../apps/web/src/features/consent/disclosure.ts'));
  });

  it('names every transmission the server makes and keeps the microphone separate', () => {
    const text = [web.AI_DISCLOSURE.summary, ...web.AI_DISCLOSURE.points].join(' ');
    for (const phrase of ['OpenAI', 'Voice capture', 'Command preview', 'Automatic classification', 'microphone is separate', 'Turning this off']) expect(text).toContain(phrase);
  });
});
