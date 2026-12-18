/**
 * DC-041 on real PostgreSQL (a disposable database created and dropped by this suite):
 *   1. GET/PATCH /consents: default deny, versioned grant for the current notice only, revoke, conflicts, owner isolation
 *   2. revoke cancels the owner's queued AI jobs (classification, transcription) and nothing else
 *   3. the BUILT API process, with loopback Supabase/OpenAI stand-ins: without consent the provider stand-in
 *      receives 0 requests while manual paths work; after a grant it receives them; after a revoke it receives no more
 *   4. a revoke that lands while a provider call is running discards the result and saves nothing
 *   5. the DC-009 classification adapter refuses an owner without consent before any request
 * Needs DATABASE_URL on loopback and `npm run build` (the npm script builds the API first).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { AI_SHARING_DOCUMENT_VERSION, databaseConsentGate } from '../../apps/api/src/modules/consent/consent.ts';
import { createAdapterFromEnv } from '../../apps/api/src/modules/classification/index.ts';
import { aliceContext, task as classificationTask } from '../integration/classification/fixtures.ts';
import { multipart, wav } from '../fixtures/security/audio.ts';
import { fakeOpenAI, fakeSupabase } from '../fixtures/security/fakes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const databaseName = `planpal_dc041_${randomBytes(8).toString('hex')}`;
const GRANT = { ai_sharing: true, document_version: AI_SHARING_DOCUMENT_VERSION };
let admin, databaseUrl, created = false;
const closers = [];

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('A loopback DATABASE_URL is required.');
  admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  url.pathname = `/${databaseName}`;
  databaseUrl = url.href;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { cwd: root, env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8', windowsHide: true });
  expect(migration.status, 'migrations must succeed').toBe(0);
});
afterAll(async () => {
  while (closers.length) await closers.pop()();
  if (created) await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
  await admin?.end();
});

/** In-process app on the disposable database. Tokens are owner ids (test identity). Consent is read from the database. */
function inProcess(extra = {}) {
  const database = new PostgresDatabase(databaseUrl);
  const app = createApp({ database, identity: { async verify(token) {
    if (!/^[0-9a-f-]{36}$/.test(token)) throw new Error('unknown test identity');
    return { ownerId: token, sessionId: '90000000-0000-4000-8000-000000000041' };
  } }, ...extra });
  closers.push(() => app.close());
  return app;
}
const call = (app, owner, method, path, payload) =>
  app.inject({ method, url: `/api/v1${path}`, headers: { authorization: `Bearer ${owner}` }, ...(payload === undefined ? {} : { payload }) });
async function ok(app, owner, method, path, status, payload) {
  const response = await call(app, owner, method, path, payload);
  expect(response.statusCode, `${method} ${path} ${response.body}`).toBe(status);
  return response.body ? response.json() : undefined;
}
const sql = async (text, params) => {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try { return (await client.query(text, params)).rows; } finally { await client.end(); }
};
const voice = async (app, owner) => {
  const audio = await multipart([{ name: 'audio', bytes: wav(1) }]);
  return app.inject({ method: 'POST', url: '/api/v1/transcriptions', payload: audio.payload, headers: { ...audio.headers, authorization: `Bearer ${owner}` } });
};
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

describe('DC-041 consent endpoints', () => {
  it('defaults to no AI sharing and writes nothing on read', async () => {
    const app = inProcess();
    const owner = randomUUID();
    const consent = await ok(app, owner, 'GET', '/consents', 200);
    expect(consent).toEqual({ owner_id: owner, version: 1, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION, granted_at: null, revoked_at: null });
    expect(await sql('SELECT 1 FROM consents WHERE owner_id = $1', [owner])).toHaveLength(0);
    expect(await sql('SELECT 1 FROM user_profiles WHERE owner_id = $1', [owner])).toHaveLength(0);
  });

  it('grants only the current notice, versions every change, and revokes', async () => {
    const app = inProcess();
    const owner = randomUUID();
    const stale = await call(app, owner, 'PATCH', '/consents', { expected_version: 1, ai_sharing: true, document_version: 'ai-sharing-older' });
    expect(stale.statusCode).toBe(422);
    expect(stale.json().error.code).toBe('VALIDATION_ERROR');
    expect((await ok(app, owner, 'GET', '/consents', 200)).ai_sharing).toBe(false);

    const granted = await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 1, ...GRANT });
    expect(granted).toMatchObject({ owner_id: owner, version: 2, ai_sharing: true, document_version: AI_SHARING_DOCUMENT_VERSION, revoked_at: null });
    expect(Date.parse(granted.granted_at)).not.toBeNaN();
    // Agreeing again to the same notice changes nothing.
    expect(await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 2, ...GRANT })).toEqual(granted);

    const conflict = await call(app, owner, 'PATCH', '/consents', { expected_version: 1, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('VERSION_CONFLICT');

    // Revoking works whatever notice version the client shows, and keeps when the notice was agreed.
    const revoked = await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 2, ai_sharing: false, document_version: 'any-shown-version' });
    expect(revoked).toMatchObject({ version: 3, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION, granted_at: granted.granted_at });
    expect(Date.parse(revoked.revoked_at)).not.toBeNaN();
    expect(await ok(app, owner, 'GET', '/consents', 200)).toEqual(revoked);
  });

  it('keeps each owner separate and refuses unauthenticated and invalid requests', async () => {
    const app = inProcess();
    const [a, b] = [randomUUID(), randomUUID()];
    await ok(app, a, 'PATCH', '/consents', 200, { expected_version: 1, ...GRANT });
    expect((await ok(app, b, 'GET', '/consents', 200)).ai_sharing).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/v1/consents' })).statusCode).toBe(401);
    expect((await call(app, b, 'PATCH', '/consents', { ai_sharing: true, document_version: AI_SHARING_DOCUMENT_VERSION })).statusCode).toBe(422);
    expect((await call(app, b, 'PATCH', '/consents', { expected_version: 1, ai_sharing: 'yes', document_version: AI_SHARING_DOCUMENT_VERSION })).statusCode).toBe(422);
    expect(await databaseConsentGate(new PostgresDatabase(databaseUrl)).allowsAiSharing(a)).toBe(true);
    expect(await databaseConsentGate(new PostgresDatabase(databaseUrl)).allowsAiSharing(b)).toBe(false);
  });

  it('a grant recorded for an older notice no longer allows transmission', async () => {
    const owner = randomUUID();
    await sql('INSERT INTO user_profiles(owner_id) VALUES ($1)', [owner]);
    await sql(`INSERT INTO consents(owner_id, ai_sharing, document_version, granted_at) VALUES ($1, true, 'ai-sharing-older', now())`, [owner]);
    const database = new PostgresDatabase(databaseUrl);
    closers.push(() => database.close());
    expect(await databaseConsentGate(database).allowsAiSharing(owner)).toBe(false);
  });

  it('revoking cancels queued classification and transcription jobs only', async () => {
    const app = inProcess();
    const owner = randomUUID();
    await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 1, ...GRANT });
    const insert = (kind, state) => sql(`INSERT INTO jobs(owner_id, kind, state, source_version, context_version, max_attempts, attempt)
      VALUES ($1, $2, $3, 1, 1, 3, $4) RETURNING id`, [owner, kind, state, state === 'queued' ? 0 : 1]).then((rows) => rows[0].id);
    const queuedClassification = await insert('classification', 'queued');
    const queuedTranscription = await insert('transcription', 'queued');
    const queuedPlanning = await insert('planning', 'queued');
    const running = await insert('classification', 'running');
    await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 2, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
    const states = Object.fromEntries((await sql('SELECT id, state FROM jobs WHERE owner_id = $1', [owner])).map((row) => [row.id, row.state]));
    expect(states).toEqual({ [queuedClassification]: 'cancelled', [queuedTranscription]: 'cancelled', [queuedPlanning]: 'queued', [running]: 'running' });
  });
});

describe('DC-041 a revoke during a provider call', () => {
  it('discards an interpretation and saves no draft', async () => {
    let release, called = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    const owner = randomUUID();
    const app = inProcess({ commands: { model: 'm', allowedOwners: new Set([owner]),
      provider: { async interpret() { called++; await gate; return { kind: 'output', text: JSON.stringify({ intent: null }) }; } } } });
    await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 1, ...GRANT });
    const pending = call(app, owner, 'POST', '/commands/interpret', { text: 'Add buy milk tomorrow' });
    while (called === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 2, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
    release();
    const response = await pending;
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('CONSENT_REQUIRED');
    expect(response.json().error.message).toMatch(/already been sent.*discarded/);
    expect(await sql('SELECT 1 FROM command_drafts WHERE owner_id = $1', [owner])).toHaveLength(0);
    expect(called).toBe(1);
  });

  it('discards a transcript', async () => {
    let release, called = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    const owner = randomUUID();
    const app = inProcess({ transcription: { model: 'm', allowedOwners: new Set([owner]),
      provider: { async transcribe() { called++; await gate; return { kind: 'text', text: 'Buy milk' }; } } } });
    await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 1, ...GRANT });
    const pending = voice(app, owner);
    while (called === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 2, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
    release();
    const response = await pending;
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('CONSENT_REQUIRED');
    expect(response.body).not.toContain('Buy milk');
  });
});

describe('DC-041 classification adapter', () => {
  it('sends nothing for an owner without consent, and sends after a grant', async () => {
    const openai = await fakeOpenAI();
    closers.push(openai.close);
    const database = new PostgresDatabase(databaseUrl);
    closers.push(() => database.close());
    const app = inProcess();
    const owner = aliceContext.ownerId; // the fixture task and context belong to this owner
    const previous = process.env.OPENAI_BASE_URL;
    process.env.OPENAI_BASE_URL = openai.url; // the SDK reads it; the stand-in is on loopback
    try {
      const classify = createAdapterFromEnv({ consent: databaseConsentGate(database) }, { OPENAI_API_KEY: 'test-only-key', CLASSIFIER_MODEL: 'test-model', CLASSIFIER_TIMEOUT_MS: '5000' });
      const input = { task: classificationTask(), context: aliceContext, now: new Date('2026-12-16T09:00:00Z') };
      await expect(classify(input)).rejects.toMatchObject({ status: 422, code: 'CONSENT_REQUIRED' });
      expect(openai.state.seen).toHaveLength(0);
      await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 1, ...GRANT });
      await classify(input); // any outcome: the point is that the request is now allowed to leave
      expect(openai.state.seen.filter((entry) => entry.path === '/v1/responses').length).toBeGreaterThan(0);
      const sent = openai.state.seen.length;
      await ok(app, owner, 'PATCH', '/consents', 200, { expected_version: 2, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
      await expect(classify(input)).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
      expect(openai.state.seen).toHaveLength(sent);
    } finally {
      if (previous === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = previous;
    }
  });
});

describe('DC-041 built API process with loopback provider stand-ins', () => {
  it('makes no provider request without consent, works manually, and stops at once on revoke', async () => {
    const supabase = await fakeSupabase();
    const openai = await fakeOpenAI({ transcript: 'Buy milk' });
    closers.push(supabase.close, openai.close);
    const owner = randomUUID(), session = randomUUID();
    const port = await freePort();
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (/^(OPENAI_|SUPABASE_|TRANSCRIPTION_|COMMANDS_|API_ACCESS_LOG|ALLOWED_ORIGINS)/.test(name)) delete env[name];
    Object.assign(env, {
      NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: String(port), DATABASE_URL: databaseUrl, API_ACCESS_LOG: 'off',
      SUPABASE_URL: supabase.url, SUPABASE_PUBLISHABLE_KEY: 'synthetic-public-key',
      OPENAI_API_KEY: 'test-only-key', OPENAI_BASE_URL: openai.url, OPENAI_MODEL_ID: 'test-model', OPENAI_TRANSCRIPTION_MODEL_ID: 'test-transcribe',
      TRANSCRIPTION_ENABLED: 'true', TRANSCRIPTION_ALLOWED_OWNERS: owner, COMMANDS_ENABLED: 'true', COMMANDS_ALLOWED_OWNERS: owner,
    });
    const child = spawn(process.execPath, ['apps/api/dist/server.js'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(child, 'exit');
    let output = '';
    child.stdout.on('data', (chunk) => { output += String(chunk); });
    child.stderr.on('data', (chunk) => { output += String(chunk); });
    try {
      const deadline = Date.now() + 10_000;
      while (!output.includes('Plan Pal API started.') && Date.now() < deadline && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(output).toContain('Plan Pal API started.');
      const token = await supabase.token(owner, session);
      const base = `http://127.0.0.1:${port}/api/v1`;
      const send = async (method, path, body, headers = {}) => {
        const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, connection: 'close', ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers },
          ...(body ? { body: body instanceof Uint8Array ? body : JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
        const text = await response.text();
        return { status: response.status, json: text ? JSON.parse(text) : null };
      };
      const upload = async () => {
        const audio = await multipart([{ name: 'audio', bytes: wav(1) }]);
        return send('POST', '/transcriptions', new Uint8Array(audio.payload), audio.headers);
      };
      const providerCalls = () => openai.state.seen.length;

      // 1. No consent: both AI paths refuse with CONSENT_REQUIRED and the provider stand-in sees nothing.
      const interpretDenied = await send('POST', '/commands/interpret', { text: 'Add buy milk tomorrow' });
      expect(interpretDenied.status).toBe(422);
      expect(interpretDenied.json.error.code).toBe('CONSENT_REQUIRED');
      const voiceDenied = await upload();
      expect(voiceDenied.status).toBe(422);
      expect(voiceDenied.json.error.code).toBe('CONSENT_REQUIRED');
      expect(providerCalls()).toBe(0);

      // 2. Manual paths keep working without consent.
      const created = await send('POST', '/tasks', { title: 'Manual task', duration_minutes: 30 });
      expect(created.status).toBe(201);
      expect((await send('PATCH', `/tasks/${created.json.id}/priority`, { expected_version: created.json.version, quadrant: 'Q2' })).status).toBe(200);
      expect((await send('GET', '/tasks')).status).toBe(200);
      expect((await send('POST', '/plans', { from: '2099-02-03T00:00:00.000Z', to: '2099-02-04T00:00:00.000Z' })).status).toBe(200);
      expect(providerCalls()).toBe(0);

      // 3. Grant: the same requests now reach the provider stand-in.
      const consent = await send('GET', '/consents');
      expect(consent.json.ai_sharing).toBe(false);
      const granted = await send('PATCH', '/consents', { expected_version: consent.json.version, ...GRANT });
      expect(granted.status).toBe(200);
      expect((await send('POST', '/commands/interpret', { text: 'Add buy milk tomorrow' })).status).toBe(200);
      const transcribed = await upload();
      expect(transcribed.status).toBe(200);
      expect(transcribed.json.text).toBe('Buy milk');
      expect(openai.state.seen.map((entry) => entry.path)).toEqual(['/v1/responses', '/v1/audio/transcriptions']);

      // 4. Revoke: the very next requests are refused and the stand-in sees nothing more.
      const revoked = await send('PATCH', '/consents', { expected_version: granted.json.version, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
      expect(revoked.status).toBe(200);
      expect((await send('POST', '/commands/interpret', { text: 'Add buy milk tomorrow' })).json.error.code).toBe('CONSENT_REQUIRED');
      expect((await upload()).json.error.code).toBe('CONSENT_REQUIRED');
      expect(providerCalls()).toBe(2);
      expect((await send('POST', '/tasks', { title: 'Still manual after revoke' })).status).toBe(201);
    } finally {
      child.kill();
      await exited;
    }
  });
});
