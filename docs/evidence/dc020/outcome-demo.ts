/**
 * DC-020 outcome demonstration (no key, no internet, no database).
 *
 * Starts the real API (createApp) on a local port with the REAL OpenAI adapter
 * pointed at a local stand-in for the provider, then uploads browser-style
 * multipart WAV recordings with fetch and prints what each account sees.
 *
 *   node --import tsx docs/evidence/dc020/outcome-demo.ts
 */
import { createServer } from 'node:http';
import OpenAI from 'openai';
import { createApp } from '../../../apps/api/src/app.js';
import { createOpenAITranscriber } from '../../../apps/api/src/modules/transcription/provider.js';
import { encodeWav, TARGET_RATE } from '../../../apps/web/src/features/voice/audio.js';

const PAID = '11111111-1111-4111-8111-111111111111';
const FREE = '22222222-2222-4222-8222-222222222222';
const tone = (seconds: number) => encodeWav(Float32Array.from({ length: Math.round(seconds * TARGET_RATE) }, (_, i) => 0.3 * Math.sin(i / 8)));

let providerCalls = 0;
const provider = createServer((request, response) => {
  request.resume();
  request.on('end', () => { providerCalls++; response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ text: 'Call the dentist on Friday' })); });
});
await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
const providerUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}/v1`;

const identity = { async verify(token: string) {
  if (token === 'paid') return { ownerId: PAID, sessionId: 'demo-paid' };
  if (token === 'free') return { ownerId: FREE, sessionId: 'demo-free' };
  throw new Error('invalid');
} };
const on = createApp({ identity, transcription: { model: 'gpt-transcribe', allowedOwners: new Set([PAID]),
  provider: createOpenAITranscriber(new OpenAI({ apiKey: 'demo-not-a-key', baseURL: providerUrl, maxRetries: 0 })) } });
const off = createApp({ identity });
await on.listen({ host: '127.0.0.1', port: 0 });
await off.listen({ host: '127.0.0.1', port: 0 });
const base = (app: typeof on) => `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;

async function send(app: typeof on, token: string | null, audio: Uint8Array<ArrayBuffer> | null) {
  const form = new FormData();
  if (audio) form.append('audio', new Blob([audio], { type: 'audio/wav' }), 'speech.wav');
  const response = await fetch(`${base(app)}/api/v1/transcriptions`, { method: 'POST', body: form, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const body = await response.json() as { text?: string; error?: { code: string; message: string } };
  return `${response.status} ${body.text !== undefined ? `text="${body.text}"` : `${body.error!.code}: ${body.error!.message}`}`;
}

const rows: Array<[string, string]> = [
  ['Not signed in, 2 s recording', await send(on, null, tone(2))],
  ['Voice switched off (default), paid account', await send(off, 'paid', tone(2))],
  ['Free account, 2 s recording', await send(on, 'free', tone(2))],
  ['Paid account, readiness check (no recording)', await send(on, 'paid', null)],
  ['Paid account, 31 s recording', await send(on, 'paid', tone(31))],
  ['Paid account, 2 s recording', await send(on, 'paid', tone(2))],
  ['Paid account, exactly 30 s recording', await send(on, 'paid', tone(30))],
];
for (const [what, result] of rows) console.log(`${what.padEnd(48)} -> ${result}`);
console.log(`Provider calls: ${providerCalls} (only the two valid paid recordings reached the provider)`);
await on.close(); await off.close(); provider.close();
const ok = providerCalls === 2 && rows[0]![1].startsWith('401') && rows[1]![1].startsWith('503') && rows[2]![1].startsWith('429 QUOTA')
  && rows[3]![1].startsWith('422') && rows[4]![1].startsWith('422') && rows[5]![1].startsWith('200') && rows[6]![1].startsWith('200');
console.log(ok ? 'OUTCOME: PASS' : 'OUTCOME: FAIL');
process.exitCode = ok ? 0 : 1;
