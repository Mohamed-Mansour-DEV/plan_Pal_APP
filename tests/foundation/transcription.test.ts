/**
 * DC-020 server: POST /api/v1/transcriptions with a fake identity and a fake provider.
 * No network, no database, no OpenAI key.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
// @ts-expect-error DC-002 publishes its validator as an untyped ES module.
import { createValidator } from '@plan-pal/contracts/validation';
import { createApp } from '../../apps/api/src/app.js';
import type { IdentityVerifier } from '../../apps/api/src/modules/identity/auth.js';
import { parseAudioForm } from '../../apps/api/src/modules/transcription/multipart.js';
import type { TranscriptionOutcome, TranscriptionProvider, TranscriptionRequest } from '../../apps/api/src/modules/transcription/provider.js';
import { createOpenAITranscriber } from '../../apps/api/src/modules/transcription/provider.js';
import { transcriptionConfig } from '../../apps/api/src/modules/transcription/config.js';
import { checkWav, MAX_UPLOAD_BYTES } from '../../apps/api/src/modules/transcription/wav.js';

// DC-041: these tests cover other rules, so the owner has AI-sharing consent (consent itself: tests/foundation/consent.test.ts, tests/consent-db).
const CONSENTED = { allowsAiSharing: async () => true };

const PAID = '11111111-1111-4111-8111-111111111111';
const FREE = '22222222-2222-4222-8222-222222222222';
const identity: IdentityVerifier = {
  async verify(token) {
    if (token === 'paid') return { ownerId: PAID, sessionId: 's-paid' };
    if (token === 'free') return { ownerId: FREE, sessionId: 's-free' };
    throw new Error('bad token');
  },
};
const validator = createValidator(Ajv2020, formats) as { response(op: string, status: number, body: unknown): { valid: boolean } };

/** Same layout as apps/web/src/features/voice/audio.ts encodeWav. */
function wav(seconds: number, options: { rate?: number; channels?: number; bits?: number } = {}) {
  const rate = options.rate ?? 16000, channels = options.channels ?? 1, bits = options.bits ?? 16;
  const dataBytes = Math.round(seconds * rate) * channels * (bits / 8);
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((c, i) => { bytes[at + i] = c.charCodeAt(0); });
  text(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels * bits / 8, true); view.setUint16(32, channels * bits / 8, true); view.setUint16(34, bits, true);
  text(36, 'data'); view.setUint32(40, dataBytes, true);
  for (let i = 44; i < bytes.length; i += 2) bytes[i] = 7; // non-zero "audio"
  return bytes;
}

/** Encode exactly like a browser FormData upload. */
async function multipart(parts: Array<{ name: string; bytes: Uint8Array<ArrayBuffer>; type?: string }>) {
  const form = new FormData();
  for (const part of parts) form.append(part.name, new Blob([part.bytes], { type: part.type ?? 'audio/wav' }), 'speech.wav');
  const request = new Request('http://local/x', { method: 'POST', body: form });
  return { payload: Buffer.from(await request.arrayBuffer()), headers: { 'content-type': request.headers.get('content-type')! } };
}

class FakeProvider implements TranscriptionProvider {
  calls: TranscriptionRequest[] = [];
  seen: Buffer[] = [];
  constructor(private outcome: () => Promise<TranscriptionOutcome> = async () => ({ kind: 'text', text: '  Buy milk tomorrow  ' })) {}
  async transcribe(request: TranscriptionRequest) { this.calls.push(request); this.seen.push(request.audio); return this.outcome(); }
}

const apps: Array<{ close(): Promise<unknown> }> = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });
function build(provider?: FakeProvider, extra: Partial<{ timeoutMs: number }> = {}) {
  const app = createApp({ identity, consent: CONSENTED, ...(provider ? { transcription: { provider, model: 'test-model', allowedOwners: new Set([PAID]), ...extra } } : {}) });
  apps.push(app);
  return app;
}
async function upload(app: ReturnType<typeof build>, token: string | null, body: { payload: Buffer; headers: Record<string, string> }) {
  return app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: body.payload,
    headers: { ...body.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
}

describe('WAV check (exact format, real duration from bytes)', () => {
  it('accepts 16 kHz mono PCM16 between 0.25 and 30 seconds', () => {
    expect(checkWav(wav(1))).toEqual({ ok: true, seconds: 1 });
    expect(checkWav(wav(30))).toEqual({ ok: true, seconds: 30 });
    expect(wav(30).length).toBe(960_044);
    expect(wav(30).length).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
  });
  it('refuses longer, shorter, other formats and damaged files', () => {
    expect(checkWav(wav(30.01))).toEqual({ ok: false, reason: 'too_long' });
    expect(checkWav(wav(0.1))).toEqual({ ok: false, reason: 'too_short' });
    expect(checkWav(wav(1, { rate: 44100 }))).toEqual({ ok: false, reason: 'unsupported_format' });
    expect(checkWav(wav(1, { channels: 2 }))).toEqual({ ok: false, reason: 'unsupported_format' });
    expect(checkWav(wav(1, { bits: 8 }))).toEqual({ ok: false, reason: 'unsupported_format' });
    expect(checkWav(new TextEncoder().encode('ID3 this is an mp3 not a wav file at all, padding padding'))).toEqual({ ok: false, reason: 'not_wav' });
    expect(checkWav(wav(1).subarray(0, 20000))).toEqual({ ok: false, reason: 'malformed' }); // truncated
    const lying = wav(1); new DataView(lying.buffer).setUint32(40, 999_999, true); // data size larger than the file
    expect(checkWav(lying)).toEqual({ ok: false, reason: 'malformed' });
    const pcmFloat = wav(1); new DataView(pcmFloat.buffer).setUint16(20, 3, true);
    expect(checkWav(pcmFloat)).toEqual({ ok: false, reason: 'unsupported_format' });
  });
});

describe('multipart reader', () => {
  it('reads exactly one audio part and exposes no enumerable data to identity hooks', async () => {
    const body = await multipart([{ name: 'audio', bytes: wav(1) }]);
    const form = parseAudioForm(body.payload, body.headers['content-type']);
    expect(Buffer.compare(form.audio!.bytes(), Buffer.from(wav(1)))).toBe(0);
    expect(Object.keys(form)).toEqual([]);
    expect(Object.keys(form.audio!)).toEqual([]);
    expect(JSON.stringify(form)).toBe('"[audio form]"');
  });
  it('refuses other fields, two files, non-WAV parts and broken bodies', async () => {
    const other = await multipart([{ name: 'owner_id', bytes: new Uint8Array([1]) }]);
    expect(() => parseAudioForm(other.payload, other.headers['content-type'])).toThrow(/Only one field/);
    const two = await multipart([{ name: 'audio', bytes: wav(1) }, { name: 'audio', bytes: wav(1) }]);
    expect(() => parseAudioForm(two.payload, two.headers['content-type'])).toThrow(/exactly one/);
    const webm = await multipart([{ name: 'audio', bytes: wav(1), type: 'audio/webm' }]);
    expect(() => parseAudioForm(webm.payload, webm.headers['content-type'])).toThrow(/audio\/wav/);
    const good = await multipart([{ name: 'audio', bytes: wav(1) }]);
    expect(() => parseAudioForm(good.payload.subarray(0, 500), good.headers['content-type'])).toThrow(/not valid multipart/);
    expect(() => parseAudioForm(good.payload, 'multipart/form-data')).toThrow(/multipart\/form-data/);
  });
});

describe('POST /api/v1/transcriptions', () => {
  it('returns contract-valid editable text for a funded owner, and wipes the upload buffer', async () => {
    const provider = new FakeProvider();
    const response = await upload(build(provider), 'paid', await multipart([{ name: 'audio', bytes: wav(2) }]));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ text: 'Buy milk tomorrow' });
    expect(validator.response('transcribe', 200, response.json()).valid).toBe(true);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]!.model).toBe('test-model');
    expect(provider.calls[0]!.timeoutMs).toBe(20_000);
    expect(provider.seen[0]!.every((byte) => byte === 0)).toBe(true); // overwritten after the call
  });

  it('requires sign-in before anything else (401)', async () => {
    const provider = new FakeProvider();
    const response = await upload(build(provider), null, await multipart([{ name: 'audio', bytes: wav(1) }]));
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHENTICATED');
    expect(provider.calls).toHaveLength(0);
  });

  it('is off by default: 503 PROVIDER_UNAVAILABLE, no provider exists', async () => {
    const response = await upload(build(), 'paid', await multipart([{ name: 'audio', bytes: wav(1) }]));
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('never calls the provider for an owner without funded voice (Free): 429 QUOTA_EXHAUSTED', async () => {
    const provider = new FakeProvider();
    const response = await upload(build(provider), 'free', await multipart([{ name: 'audio', bytes: wav(1) }]));
    expect(response.statusCode).toBe(429);
    expect(response.json().error.code).toBe('QUOTA_EXHAUSTED');
    expect(provider.calls).toHaveLength(0);
  });

  it('refuses an ineligible upload before reading the body (even one over the size limit)', async () => {
    const provider = new FakeProvider();
    const big = await multipart([{ name: 'audio', bytes: new Uint8Array(MAX_UPLOAD_BYTES * 2) }]);
    const free = await upload(build(provider), 'free', big);
    expect(free.statusCode).toBe(429);
    const off = await upload(build(), 'paid', big);
    expect(off.statusCode).toBe(503);
  });

  it('bounds the upload size: 422 VALIDATION_ERROR, provider not called', async () => {
    const provider = new FakeProvider();
    const response = await upload(build(provider), 'paid', await multipart([{ name: 'audio', bytes: new Uint8Array(MAX_UPLOAD_BYTES * 2) }]));
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'The upload is too large.' });
    expect(provider.calls).toHaveLength(0);
  });

  it('checks the decoded duration and format: > 30 s, other formats and a missing file are 422', async () => {
    const provider = new FakeProvider();
    const app = build(provider);
    const long = await upload(app, 'paid', await multipart([{ name: 'audio', bytes: wav(30.5) }]));
    expect(long.statusCode).toBe(422);
    expect(long.json().error.message).toMatch(/30 seconds/);
    const stereo = await upload(app, 'paid', await multipart([{ name: 'audio', bytes: wav(1, { channels: 2 }) }]));
    expect(stereo.statusCode).toBe(422);
    const empty = await upload(app, 'paid', await multipart([]));
    expect(empty.statusCode).toBe(422);
    expect(empty.json().error.message).toMatch(/Attach one recording/);
    const json = await app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: { audio: 'aGVsbG8=' }, headers: { authorization: 'Bearer paid' } });
    expect(json.statusCode).toBe(422);
    expect(provider.calls).toHaveLength(0);
  });

  it('readiness probe: an empty upload tells the page off / not eligible / ready without the microphone', async () => {
    const probe = await multipart([]);
    expect((await upload(build(), 'paid', probe)).statusCode).toBe(503);
    expect((await upload(build(new FakeProvider()), 'free', probe)).statusCode).toBe(429);
    expect((await upload(build(new FakeProvider()), 'paid', probe)).statusCode).toBe(422);
  });

  it('rejects ownership fields in the form like every other route (DC-003)', async () => {
    const provider = new FakeProvider();
    const response = await upload(build(provider), 'paid', await multipart([{ name: 'owner_id', bytes: new TextEncoder().encode(FREE) }]));
    expect(response.statusCode).toBe(422);
    expect(provider.calls).toHaveLength(0);
  });

  it('maps provider timeout and failure to 503 and never returns partial text', async () => {
    for (const outcome of [{ kind: 'timeout' } as const, { kind: 'error', httpStatus: 500 } as const, { kind: 'error', httpStatus: null } as const]) {
      const response = await upload(build(new FakeProvider(async () => outcome)), 'paid', await multipart([{ name: 'audio', bytes: wav(1) }]));
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('PROVIDER_UNAVAILABLE');
    }
    const huge = await upload(build(new FakeProvider(async () => ({ kind: 'text', text: 'x'.repeat(2001) }))), 'paid', await multipart([{ name: 'audio', bytes: wav(1) }]));
    expect(huge.statusCode).toBe(503);
  });

  it('allows one transcription in flight per owner (429 RATE_LIMITED)', async () => {
    const releases: Array<() => void> = [];
    const provider = new FakeProvider(() => new Promise((resolve) => { releases.push(() => resolve({ kind: 'text', text: 'ok' })); }));
    const app = build(provider);
    const body = await multipart([{ name: 'audio', bytes: wav(1) }]);
    const first = upload(app, 'paid', body);
    while (provider.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await upload(app, 'paid', await multipart([{ name: 'audio', bytes: wav(1) }]));
    expect(second.statusCode).toBe(429);
    expect(second.json().error.code).toBe('RATE_LIMITED');
    expect(provider.calls).toHaveLength(1);
    releases.shift()!();
    expect((await first).statusCode).toBe(200);
    const third = upload(app, 'paid', await multipart([{ name: 'audio', bytes: wav(1) }]));
    while (provider.calls.length === 1) await new Promise((resolve) => setTimeout(resolve, 5));
    releases.shift()!();
    expect((await third).statusCode).toBe(200); // the slot is released after completion
  });

  it('a wrong Content-Type is 422, not 500, and never reaches the provider (review fix)', async () => {
    const provider = new FakeProvider();
    const app = build(provider);
    for (const type of ['audio/wav', 'audio/x-wav', 'application/octet-stream', 'text/plain']) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: Buffer.from(wav(1)), headers: { 'content-type': type, authorization: 'Bearer paid' } });
      expect(response.statusCode, type).toBe(422);
      expect(response.json().error.code, type).toBe('VALIDATION_ERROR');
    }
    const json = await app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: { audio: 'x' }, headers: { authorization: 'Bearer paid' } });
    expect(json.statusCode).toBe(422);
    const tooBig = await app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: Buffer.alloc(MAX_UPLOAD_BYTES * 2), headers: { 'content-type': 'audio/wav', authorization: 'Bearer paid' } });
    expect(tooBig.statusCode).toBe(422);
    // Eligibility still comes first: Free is refused before the body type matters.
    const free = await app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: Buffer.from(wav(1)), headers: { 'content-type': 'audio/wav', authorization: 'Bearer free' } });
    expect(free.statusCode).toBe(429);
    expect(provider.calls).toHaveLength(0);
  });

  it('does not change other routes: multipart elsewhere is still refused', async () => {
    const app = build(new FakeProvider());
    const response = await app.inject({ method: 'POST', url: '/api/v1/tasks', ...(await multipart([{ name: 'audio', bytes: wav(1) }])), headers: { ...(await multipart([{ name: 'audio', bytes: wav(1) }])).headers, authorization: 'Bearer paid' } });
    expect(response.statusCode).not.toBe(200);
    expect(response.statusCode).not.toBe(201);
  });
});

describe('OpenAI transcriber adapter (no network)', () => {
  const fakeClient = (create: (body: unknown, options: unknown) => Promise<unknown>) => ({ audio: { transcriptions: { create } } }) as never;
  it('sends a WAV file with the configured model, no retries and the 20 s timeout', async () => {
    let seen: { body: { file: File; model: string }; options: { maxRetries: number; timeout: number } } | undefined;
    const provider = createOpenAITranscriber(fakeClient(async (body, options) => { seen = { body, options } as never; return { text: 'hello' }; }));
    expect(await provider.transcribe({ audio: Buffer.from(wav(1)), model: 'm', timeoutMs: 20_000 })).toEqual({ kind: 'text', text: 'hello' });
    expect(seen!.body.model).toBe('m');
    expect(seen!.body.file.name).toBe('speech.wav');
    expect(seen!.body.file.type).toBe('audio/wav');
    expect(seen!.options).toMatchObject({ maxRetries: 0, timeout: 20_000 });
  });
  it('turns an abort into a timeout and other failures into errors', async () => {
    const slow = createOpenAITranscriber(fakeClient((_b, options) => new Promise((_r, reject) => {
      (options as { signal: AbortSignal }).signal.addEventListener('abort', () => reject(new Error('aborted')));
    })));
    expect(await slow.transcribe({ audio: Buffer.from(wav(1)), model: 'm', timeoutMs: 30 })).toEqual({ kind: 'timeout' });
    const broken = createOpenAITranscriber(fakeClient(async () => { throw new Error('socket'); }));
    expect(await broken.transcribe({ audio: Buffer.from(wav(1)), model: 'm', timeoutMs: 1000 })).toEqual({ kind: 'error', httpStatus: null });
  });
});

describe('transcription configuration', () => {
  it('is off unless TRANSCRIPTION_ENABLED=true', () => {
    expect(transcriptionConfig({})).toBeUndefined();
    expect(transcriptionConfig({ TRANSCRIPTION_ENABLED: 'false', OPENAI_API_KEY: 'sk-test' })).toBeUndefined();
  });
  it('fails startup naming fields only, never values', () => {
    const secret = 'sk-secret-value-123';
    let message = '';
    try { transcriptionConfig({ TRANSCRIPTION_ENABLED: 'true', OPENAI_API_KEY: secret, TRANSCRIPTION_ALLOWED_OWNERS: 'not-a-uuid' }); }
    catch (error) { message = (error as Error).message; }
    expect(message).toBe('Invalid environment configuration: OPENAI_TRANSCRIPTION_MODEL_ID, TRANSCRIPTION_ALLOWED_OWNERS.');
    expect(message).not.toContain(secret);
    expect(() => transcriptionConfig({ TRANSCRIPTION_ENABLED: 'yes' })).toThrow(/TRANSCRIPTION_ENABLED/);
    // Switched on with nobody allowed is a mistake, not "open to everyone".
    expect(() => transcriptionConfig({ TRANSCRIPTION_ENABLED: 'true', OPENAI_API_KEY: 'sk-test', OPENAI_TRANSCRIPTION_MODEL_ID: 'gpt-transcribe', TRANSCRIPTION_ALLOWED_OWNERS: ' ' }))
      .toThrow('Invalid environment configuration: TRANSCRIPTION_ALLOWED_OWNERS.');
  });
  it('reads a complete configuration', () => {
    const config = transcriptionConfig({ TRANSCRIPTION_ENABLED: 'true', OPENAI_API_KEY: 'sk-test', OPENAI_TRANSCRIPTION_MODEL_ID: 'gpt-transcribe', TRANSCRIPTION_ALLOWED_OWNERS: ` ${PAID.toUpperCase()} ,${FREE}` });
    expect(config!.model).toBe('gpt-transcribe');
    expect([...config!.allowedOwners]).toEqual([PAID, FREE]);
  });
});

describe('OpenAI transcriber over real HTTP (local stand-in for the provider, no key, no internet)', () => {
  it('posts the WAV as multipart with the model, once, and reads the text', async () => {
    const { createServer } = await import('node:http');
    const OpenAI = (await import('openai')).default;
    const seen: Array<{ url: string; auth: string; type: string; body: Buffer }> = [];
    let status = 200;
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        seen.push({ url: request.url ?? '', auth: request.headers.authorization ?? '', type: request.headers['content-type'] ?? '', body: Buffer.concat(chunks) });
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(status === 200 ? JSON.stringify({ text: 'Call the dentist' }) : JSON.stringify({ error: { message: 'down' } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const provider = createOpenAITranscriber(new OpenAI({ apiKey: 'test-only-key', baseURL: `http://127.0.0.1:${port}/v1`, maxRetries: 0 }));
      const audio = Buffer.from(wav(1.5));
      expect(await provider.transcribe({ audio, model: 'gpt-transcribe', timeoutMs: 5000 })).toEqual({ kind: 'text', text: 'Call the dentist' });
      expect(seen).toHaveLength(1);
      expect(seen[0]!.url).toBe('/v1/audio/transcriptions');
      expect(seen[0]!.auth).toBe('Bearer test-only-key');
      expect(seen[0]!.type).toMatch(/^multipart\/form-data; boundary=/);
      const body = seen[0]!.body;
      expect(body.includes(Buffer.from('name="model"\r\n\r\ngpt-transcribe'))).toBe(true);
      expect(body.includes(Buffer.from('filename="speech.wav"'))).toBe(true);
      expect(body.includes(Buffer.from('Content-Type: audio/wav'))).toBe(true);
      expect(body.includes(audio)).toBe(true); // the exact bytes, unchanged
      status = 500;
      expect(await provider.transcribe({ audio, model: 'gpt-transcribe', timeoutMs: 5000 })).toEqual({ kind: 'error', httpStatus: 500 });
      expect(seen).toHaveLength(2); // no retry
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
