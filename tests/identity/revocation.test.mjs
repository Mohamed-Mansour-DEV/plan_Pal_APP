import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../../apps/api/src/app.ts';
import { IdentityError, SupabaseIdentity } from '../../apps/api/src/modules/identity/auth.ts';

// DC-036: account deletion revokes every session of the account, including
// native apps on other devices. Simulated provider HTTP, as in auth.test.mjs.
const owner = '10000000-0000-4000-8000-000000000001';
const phone = '20000000-0000-4000-8000-000000000001';
const browser = '20000000-0000-4000-8000-000000000002';
let provider, origin, key, app, identity;
let sessions, logouts, logoutStatus;
beforeAll(async () => {
  key = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(key.publicKey), kid: 'test-key', alg: 'ES256', use: 'sig' };
  provider = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url.endsWith('/jwks.json')) return response.end(JSON.stringify({ keys: [jwk] }));
    const bearer = request.headers.authorization?.replace('Bearer ', '') ?? '';
    const sid = JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString() || '{}').session_id;
    if (request.url === '/auth/v1/user') return response.end(JSON.stringify({ id: owner, email_confirmed_at: new Date().toISOString() }));
    if (request.url === '/rest/v1/rpc/planpal_session_active') return response.end(JSON.stringify(sessions.has(sid)));
    if (request.url.startsWith('/auth/v1/logout')) {
      logouts.push({ url: request.url, method: request.method, apikey: request.headers.apikey, sid });
      if (logoutStatus !== 204) { response.statusCode = logoutStatus; return response.end('{}'); }
      if (request.url === '/auth/v1/logout?scope=global') sessions.clear();
      response.statusCode = 204; return response.end();
    }
    response.statusCode = 404; response.end('{}');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${provider.address().port}`;
  identity = new SupabaseIdentity({ url: origin, key: 'synthetic-public-key' });
  app = createApp({ identity, allowedOrigins: [] });
  await app.ready();
});
beforeEach(() => { sessions = new Set([phone, browser]); logouts = []; logoutStatus = 204; });
afterAll(async () => { await app?.close(); if (provider) await new Promise(resolve => provider.close(resolve)); });
async function token(sessionId) {
  return new SignJWT({ role: 'authenticated', session_id: sessionId })
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' }).setSubject(owner)
    .setIssuer(`${origin}/auth/v1`).setAudience('authenticated').setIssuedAt().setExpirationTime('5m')
    .sign(key.privateKey);
}
// A native app sends no Origin header; the API must accept it like any non-browser client.
const call = async (jwt) => (await app.inject({ method: 'GET', url: '/api/v1/identity/session', headers: { authorization: `Bearer ${jwt}` } })).statusCode;

describe('DC-036 deletion session revocation (simulated provider HTTP)', () => {
  it('accepts native requests without an Origin header while the session is active', async () => {
    expect(await call(await token(phone))).toBe(200);
  });

  it('revokes every session of the account so other devices are rejected at once', async () => {
    const phoneToken = await token(phone);
    const browserToken = await token(browser);
    expect(await call(phoneToken)).toBe(200);
    await identity.revokeAllSessions(browserToken);
    expect(logouts).toEqual([{ url: '/auth/v1/logout?scope=global', method: 'POST', apikey: 'synthetic-public-key', sid: browser }]);
    // Both JWTs are still signed and unexpired, yet neither reaches the API.
    expect(await call(phoneToken)).toBe(401);
    expect(await call(browserToken)).toBe(401);
  });

  it('fails closed when the provider does not confirm revocation', async () => {
    for (const [status, unavailable] of [[500, true], [503, true], [401, false], [404, false]]) {
      logoutStatus = status;
      const error = await identity.revokeAllSessions(await token(phone)).catch(e => e);
      expect(error).toBeInstanceOf(IdentityError);
      expect(error.unavailable).toBe(unavailable);
      expect(error.message).toBe('Identity verification failed.');
    }
    expect(sessions.size).toBe(2);
  });

  it('fails closed when the provider cannot be reached', async () => {
    const offline = new SupabaseIdentity({ url: 'http://127.0.0.1:9', key: 'synthetic-public-key' });
    const error = await offline.revokeAllSessions(await token(phone)).catch(e => e);
    expect(error).toBeInstanceOf(IdentityError);
    expect(error.unavailable).toBe(true);
  });
});
