import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../../apps/api/src/app.ts';
import { identityConfig, SupabaseIdentity } from '../../apps/api/src/modules/identity/auth.ts';
import { readAllowedOrigins } from '../../apps/api/src/modules/identity/origins.ts';
import { operations } from '../../packages/contracts/src/definitions.mjs';

const owner = '10000000-0000-4000-8000-000000000001';
const sid = '20000000-0000-4000-8000-000000000001';
let provider, origin, key, app;
let active, confirmed, available, userId;
let calls = 0;
beforeAll(async () => {
  key = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(key.publicKey), kid: 'test-key', alg: 'ES256', use: 'sig' };
  provider = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url.endsWith('/jwks.json')) return response.end(JSON.stringify({ keys: [jwk] }));
    calls++;
    if (!available) { response.statusCode = 503; return response.end(JSON.stringify({ private: 'DO-NOT-ECHO-PROVIDER-DETAIL' })); }
    if (request.url === '/auth/v1/user') return response.end(JSON.stringify({ id: userId, email_confirmed_at: confirmed ? new Date().toISOString() : null }));
    if (request.url === '/rest/v1/rpc/planpal_session_active') return response.end(JSON.stringify(active));
    response.statusCode = 404; response.end('{}');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${provider.address().port}`;
  app = createApp({ identity: new SupabaseIdentity({ url: origin, key: 'synthetic-public-key' }), allowedOrigins: ['http://127.0.0.1:5173'] });
  await app.ready();
});
beforeEach(() => { active = true; confirmed = true; available = true; userId = owner; calls = 0; });
afterAll(async () => { await app?.close(); if (provider) await new Promise(resolve => provider.close(resolve)); });
async function token(overrides = {}, signingKey = key.privateKey) {
  return new SignJWT({ role: 'authenticated', session_id: sid, ...overrides })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' }).setSubject(owner)
    .setIssuer(`${origin}/auth/v1`).setAudience('authenticated').setIssuedAt().setExpirationTime('5m')
    .sign(signingKey);
}
async function claimsToken(claims) {
  return new SignJWT({ role: 'authenticated', sub: owner, session_id: sid, iss: `${origin}/auth/v1`, aud: 'authenticated', iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+300, ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' }).sign(key.privateKey);
}
async function request(jwt, options = {}) {
  return app.inject({ method: 'GET', url: '/api/v1/identity/session', ...options, headers: { authorization: `Bearer ${jwt}`, ...options.headers } });
}
describe('DC-003 signed-token and provider boundary (simulated provider HTTP)', () => {
  it('verifies signature, account and active session before exposing identity', async () => {
    const response = await request(await token());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ owner_id: owner, session_id: sid });
    expect(response.headers['cache-control']).toBe('no-store'); expect(calls).toBe(2);
  });
  it('rejects revoked sessions even while their signed JWT has not expired', async () => {
    const jwt = await token(); expect((await request(jwt)).statusCode).toBe(200);
    active = false; expect((await request(jwt)).statusCode).toBe(401);
  });
  for (const [name, claims] of Object.entries({ expired: { exp: 1 }, future: { nbf: 4102444800 }, issuer: { iss: 'https://attacker.invalid/auth/v1' }, audience: { aud: 'anon' }, role: { role: 'service_role' }, anonymous: { is_anonymous: true }, session: { session_id: 'bad' }, subject: { sub: 'bad' }, missingExpiry: { exp: undefined } })) {
    it(`rejects ${name} claims`, async () => { expect((await request(await claimsToken(claims))).statusCode).toBe(401); expect(calls).toBe(0); });
  }
  it('rejects forged signatures and malformed tokens', async () => {
    const attacker = await generateKeyPair('ES256');
    expect((await request(await token({}, attacker.privateKey))).statusCode).toBe(401);
    expect((await request('not-a-jwt')).statusCode).toBe(401);
  });
  it('rejects unconfirmed and mismatched provider accounts', async () => {
    confirmed = false; expect((await request(await token())).statusCode).toBe(401);
    confirmed = true; userId = sid; expect((await request(await token())).statusCode).toBe(401);
  });
  it('fails closed on provider outage without echoing sensitive details', async () => {
    available = false; const response = await request(await token());
    expect(response.statusCode).toBe(503); expect(response.body).not.toContain('DO-NOT-ECHO');
    expect(response.json().error.code).toBe('PROVIDER_UNAVAILABLE');
  });
  it('allows exact origins and rejects foreign origins', async () => {
    const jwt = await token();
    const allowed = await request(jwt, { headers: { origin: 'http://127.0.0.1:5173' } });
    expect(allowed.headers['access-control-allow-origin']).toBe('http://127.0.0.1:5173');
    expect((await request(jwt, { headers: { origin: 'https://evil.invalid' } })).statusCode).toBe(403);
  });
  it('permits preflight only for allowed origins and headers', async () => {
    const response = await app.inject({ method: 'OPTIONS', url: '/api/v1/identity/session', headers: { origin: 'http://127.0.0.1:5173', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
    expect(response.statusCode).toBe(204);
  });
  it('rejects nested ownership fields and query ownership fields', async () => {
    const jwt = await token();
    expect((await request(jwt, { method: 'POST', url: '/api/v1/tasks', payload: { nested: [{ owner_id: owner }] } })).statusCode).toBe(422);
    expect((await request(jwt, { url: `/api/v1/tasks?userId=${owner}` })).statusCode).toBe(422);
  });
  it('does not treat inherited object keys as resource reference names', async () => {
    const response = await request(await token(), {url:`/api/v1/identity/session?toString=${owner}&constructor=${owner}`});
    expect(response.statusCode).toBe(200);
    expect(response.json().owner_id).toBe(owner);
  });
  for (const operation of operations) {
    // DC-040 implemented the public proof flow: it skips the account JWT gate but
    // still fails closed (invalid input, or no receipt-scoped token).
    it(`${operation.public || operation.receipt ? 'keeps public proof flow outside account auth and fails closed' : 'rejects unauthenticated'} ${operation.method} /api/v1${operation.path}`, async () => {
      const url = '/api/v1' + operation.path.replace(/\{[^}]+\}/g, owner);
      const response = await app.inject({ method: operation.method, url });
      expect(response.statusCode).toBe(operation.public ? 422 : 401);
      expect(response.json().error.code).toBe(operation.public ? 'VALIDATION_ERROR' : 'UNAUTHENTICATED');
      if (operation.receipt) expect(response.json().error.message).toBe('A receipt link is required.');
    });
  }
  it('keeps health checks public and fails closed when auth is not configured', async () => {
    const unconfigured = createApp();
    try {
      expect((await unconfigured.inject('/health/live')).statusCode).toBe(200);
      expect((await unconfigured.inject({ url: '/api/v1/identity/session', headers: { authorization: `Bearer ${await token()}` } })).statusCode).toBe(503);
    } finally { await unconfigured.close(); }
  });
  it('does not bypass identity through encoded static API path segments', async () => {
    const protectedApp = createApp();
    try {
      for (const url of ['/api/%761/tasks/a', '/%61pi/v1/tasks/a', '/api/v%31/tasks/a', '/%61pi/%761/tasks/a']) {
        const response = await protectedApp.inject({ url });
        expect(response.statusCode).toBe(401);
      }
    } finally { await protectedApp.close(); }
  });
  it('validates origin/provider settings without echoing bad values', () => {
    expect(identityConfig({})).toBeUndefined();
    expect(() => identityConfig({ SUPABASE_URL: 'http://evil.invalid/private', SUPABASE_PUBLISHABLE_KEY: 'private-value' })).toThrow('SUPABASE_URL');
    expect(() => readAllowedOrigins('https://evil.invalid/private-value')).toThrow('ALLOWED_ORIGINS');
    expect(readAllowedOrigins('http://127.0.0.1:5173,https://app.example')).toEqual(['http://127.0.0.1:5173', 'https://app.example']);
  });
});
