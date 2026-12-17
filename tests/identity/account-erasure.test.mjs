import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { IdentityError, recentPrimarySignIn, SupabaseIdentity } from '../../apps/api/src/modules/identity/auth.ts';
import { accountErasureConfig, AccountProviderError, HttpDeletionMailer, SupabaseAccountAdmin } from '../../apps/api/src/modules/account/provider.ts';
import { FixedWindowLimiter } from '../../apps/api/src/modules/account/routes.ts';

// DC-040 provider adapters against loopback HTTP stand-ins. No real provider or key.
const owner = '10000000-0000-4000-8000-000000000001';
const session = '20000000-0000-4000-8000-000000000001';
let server, origin, key, calls, reply;
beforeAll(async () => {
  key = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(key.publicKey), kid: 'k', alg: 'ES256', use: 'sig' };
  server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      if (request.url.endsWith('/jwks.json')) return response.end(JSON.stringify({ keys: [jwk] }));
      if (request.url === '/auth/v1/user') return response.end(JSON.stringify({ id: owner, email_confirmed_at: '2026-12-01T00:00:00Z' }));
      if (request.url === '/rest/v1/rpc/planpal_session_active') return response.end('true');
      calls.push({ method: request.method, url: request.url, headers: request.headers, body });
      response.statusCode = reply.status;
      response.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { calls = []; reply = { status: 200, body: {} }; });
afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

async function jwt(amr) {
  return new SignJWT({ role: 'authenticated', session_id: session, ...(amr ? { amr } : {}) })
    .setProtectedHeader({ alg: 'ES256', kid: 'k' }).setSubject(owner).setIssuer(`${origin}/auth/v1`)
    .setAudience('authenticated').setIssuedAt().setExpirationTime('5m').sign(key.privateKey);
}

describe('DC-040 re-authentication proof', () => {
  const now = 1_800_000_000;
  it('accepts only a recent primary sign-in', () => {
    expect(recentPrimarySignIn({ amr: [{ method: 'password', timestamp: now - 10 }] }, now)).toBe(true);
    expect(recentPrimarySignIn({ amr: [{ method: 'otp', timestamp: now - 300 }] }, now)).toBe(true);
    expect(recentPrimarySignIn({ amr: [{ method: 'password', timestamp: now - 301 }] }, now)).toBe(false);
    expect(recentPrimarySignIn({ amr: [{ method: 'password', timestamp: now + 3600 }] }, now)).toBe(false);
    expect(recentPrimarySignIn({ amr: [{ method: 'token_refresh', timestamp: now }] }, now)).toBe(false);
    expect(recentPrimarySignIn({ amr: [{ method: 'password', timestamp: String(now) }] }, now)).toBe(false);
    expect(recentPrimarySignIn({}, now)).toBe(false);
  });
  it('verifies the token fully, then requires fresh amr', async () => {
    const identity = new SupabaseIdentity({ url: origin, key: 'synthetic-public-key' });
    const fresh = await identity.verifyReauthentication(await jwt([{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }]));
    expect(fresh).toEqual({ ownerId: owner, sessionId: session });
    await expect(identity.verifyReauthentication(await jwt())).rejects.toBeInstanceOf(IdentityError);
    await expect(identity.verifyReauthentication(await jwt([{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 900 }]))).rejects.toBeInstanceOf(IdentityError);
    await expect(identity.verifyReauthentication('forged.token.value')).rejects.toBeInstanceOf(IdentityError);
  });
});

describe('DC-040 Supabase admin adapter', () => {
  const adminFor = () => new SupabaseAccountAdmin({ url: origin, secret: 'synthetic-secret' });
  it('sends the secret key only to the admin endpoints and treats a missing account as deleted', async () => {
    reply = { status: 200, body: {} };
    await adminFor().deleteAccount(owner.toUpperCase());
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: `/auth/v1/admin/users/${owner}` });
    expect(calls[0].headers).toMatchObject({ apikey: 'synthetic-secret', authorization: 'Bearer synthetic-secret' });
    reply = { status: 404, body: { code: 'user_not_found' } };
    await adminFor().deleteAccount(owner);
    expect(await adminFor().accountExists(owner)).toBe(false);
    expect(await adminFor().accountEmail(owner)).toBeNull();
    reply = { status: 500, body: {} };
    await expect(adminFor().deleteAccount(owner)).rejects.toBeInstanceOf(AccountProviderError);
    await expect(adminFor().accountExists(owner)).rejects.toBeInstanceOf(AccountProviderError);
  });
  it('validates provider answers', async () => {
    reply = { status: 200, body: owner };
    expect(await adminFor().findAccountByEmail('a@example.invalid')).toBe(owner);
    expect(JSON.parse(calls[0].body)).toEqual({ p_email: 'a@example.invalid' });
    reply = { status: 200, body: null };
    expect(await adminFor().findAccountByEmail('a@example.invalid')).toBeNull();
    reply = { status: 200, body: 'not-a-uuid' };
    await expect(adminFor().findAccountByEmail('a@example.invalid')).rejects.toBeInstanceOf(AccountProviderError);
    reply = { status: 200, body: { id: '10000000-0000-4000-8000-000000000009', email: 'x@example.invalid' } };
    await expect(adminFor().accountEmail(owner)).rejects.toBeInstanceOf(AccountProviderError);
    reply = { status: 200, body: { id: owner, email: 'a@example.invalid' } };
    expect(await adminFor().accountEmail(owner)).toBe('a@example.invalid');
    const before = calls.length;
    await expect(adminFor().deleteAccount('../../users')).rejects.toBeInstanceOf(AccountProviderError);
    expect(calls.length).toBe(before);
  });
  it('mail relay posts one JSON message with its own bearer token', async () => {
    const mailer = new HttpDeletionMailer({ url: `${origin}/send`, token: 'synthetic-mail', from: 'privacy@example.invalid' });
    reply = { status: 202 };
    await mailer.send({ to: 'a@example.invalid', subject: 'S', text: 'T' });
    expect(calls[0].headers.authorization).toBe('Bearer synthetic-mail');
    expect(JSON.parse(calls[0].body)).toEqual({ from: 'privacy@example.invalid', to: 'a@example.invalid', subject: 'S', text: 'T' });
    reply = { status: 500 };
    await expect(mailer.send({ to: 'a@example.invalid', subject: 'S', text: 'T' })).rejects.toBeInstanceOf(AccountProviderError);
  });
});

describe('DC-040 owner configuration', () => {
  it('is optional, validated per group and never echoes values', () => {
    expect(accountErasureConfig({})).toEqual({});
    expect(accountErasureConfig({ SUPABASE_URL: 'https://project.example.invalid', SUPABASE_SECRET_KEY: ' s3cret ', DELETION_MAIL_URL: 'https://mail.example.invalid/send',
      DELETION_MAIL_TOKEN: 't', DELETION_MAIL_FROM: 'privacy@example.invalid', PUBLIC_WEB_ORIGIN: 'https://app.example.invalid' })).toEqual({
      admin: { url: 'https://project.example.invalid', secret: 's3cret' },
      mail: { url: 'https://mail.example.invalid/send', token: 't', from: 'privacy@example.invalid' },
      publicOrigin: 'https://app.example.invalid',
    });
    const bad = [
      { SUPABASE_SECRET_KEY: 'super-secret-value' },
      { SUPABASE_URL: 'http://project.example.invalid', SUPABASE_SECRET_KEY: 'super-secret-value' },
      { DELETION_MAIL_URL: 'https://mail.example.invalid', DELETION_MAIL_TOKEN: 'super-secret-value' },
      { DELETION_MAIL_URL: 'http://mail.example.invalid', DELETION_MAIL_TOKEN: 'super-secret-value', DELETION_MAIL_FROM: 'a@example.invalid' },
      { PUBLIC_WEB_ORIGIN: 'https://app.example.invalid/path' },
    ];
    for (const env of bad) {
      let message = '';
      try { accountErasureConfig(env); } catch (error) { message = error.message; }
      expect(message).toMatch(/^Invalid environment configuration: /);
      expect(message).not.toContain('super-secret-value');
    }
  });
});

describe('DC-040 public route limiter', () => {
  it('limits per key per window and stays bounded', () => {
    let now = 0;
    const limiter = new FixedWindowLimiter(2, 1000, 2, () => now);
    expect([limiter.allow('a'), limiter.allow('a'), limiter.allow('a')]).toEqual([true, true, false]);
    expect(limiter.allow('b')).toBe(true);
    expect(limiter.allow('c')).toBe(false); // full: refuse rather than grow
    now = 1000;
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('c')).toBe(true);
  });
});
