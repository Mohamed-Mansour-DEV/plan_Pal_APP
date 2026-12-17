import { Platform } from 'react-native';

import { createNativeIdentity } from '../runtime';
import { config, MemorySecureStore, OWNER_A, session } from './fakes';

/**
 * The adapter around the real, pinned supabase-js client. Only the network
 * (Supabase Auth and the Plan Pal API) and the OS secure store are doubles.
 */
function setup() {
  const store = new MemorySecureStore();
  const requests: { url: string; body: unknown }[] = [];
  const api = new Set<string>([`token-${OWNER_A}`, 'token-refreshed', 'token-recovered']);
  let refresh: 'ok' | 'rejected' = 'ok';
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = jest.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
    requests.push({ url, body });
    if (url.startsWith('https://api.test/')) {
      const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
      return api.has(token) ? json(200, { ok: true }) : json(401, { error: { code: 'UNAUTHENTICATED' } });
    }
    if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
      return refresh === 'ok' ? json(200, session(OWNER_A, 'token-refreshed')) : json(400, { error: 'invalid_grant', error_description: 'Refresh Token Not Found', code: 'refresh_token_not_found' });
    }
    if (url.includes('/auth/v1/recover')) return json(200, {});
    if (url.includes('/auth/v1/token?grant_type=pkce')) return json(200, session(OWNER_A, 'token-recovered'));
    if (url.includes('/auth/v1/logout')) return new Response(null, { status: 204 });
    if (url.endsWith('/auth/v1/user') && init?.method === 'PUT') return json(200, session(OWNER_A).user);
    return json(404, {});
  });
  const identity = createNativeIdentity(config, store, fetchImpl);
  return {
    store,
    requests,
    identity,
    rejectRefresh: () => {
      refresh = 'rejected';
    },
    // The API stops accepting the first access token, as it does once that JWT expires.
    expireFirstToken: () => {
      api.delete(`token-${OWNER_A}`);
    },
  };
}

describe(`native identity with supabase-js (${Platform.OS})`, () => {
  it('cold launch restores a valid session from secure storage without signing in again', async () => {
    const { store, identity, requests } = setup();
    store.items.set('planpal.auth', JSON.stringify(session(OWNER_A)));
    await identity.restore();
    expect(identity.snapshot.status).toBe('signedIn');
    expect(requests.map((r) => r.url)).toEqual(['https://api.test/api/v1/identity/session']);
  });

  it('cold launch with an expired access token refreshes it before using the API', async () => {
    const { store, identity, requests } = setup();
    store.items.set('planpal.auth', JSON.stringify(session(OWNER_A, `token-${OWNER_A}`, -60)));
    await identity.restore();
    expect(identity.snapshot.status).toBe('signedIn');
    expect(identity.snapshot.session?.access_token).toBe('token-refreshed');
    expect(requests.at(-1)?.url).toBe('https://api.test/api/v1/identity/session');
    expect(JSON.parse(store.items.get('planpal.auth') ?? '{}')).toMatchObject({ access_token: 'token-refreshed' });
  });

  it('returning from a long background refreshes the expired token before verifying, and stays signed in', async () => {
    const { store, identity, requests, expireFirstToken } = setup();
    store.items.set('planpal.auth', JSON.stringify(session(OWNER_A)));
    await identity.restore();
    expect(identity.snapshot.session?.access_token).toBe(`token-${OWNER_A}`);
    // Background: auto-refresh is stopped, then more than an hour passes.
    await identity.setForeground(false);
    expireFirstToken();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 2 * 60 * 60 * 1000);
    try {
      requests.length = 0;
      await expect(identity.resume()).resolves.toBe(true);
    } finally {
      clock.mockRestore();
    }
    expect(identity.snapshot.status).toBe('signedIn');
    expect(identity.snapshot.session?.access_token).toBe('token-refreshed');
    const urls = requests.map((r) => r.url);
    const refreshAt = urls.findIndex((url) => url.includes('grant_type=refresh_token'));
    const verifyAt = urls.indexOf('https://api.test/api/v1/identity/session');
    expect(refreshAt).toBeGreaterThanOrEqual(0);
    expect(verifyAt).toBeGreaterThan(refreshAt);
    expect(store.items.has('planpal.auth')).toBe(true);
  });

  it('an expired session whose refresh is rejected is removed and never reaches the API', async () => {
    const { store, identity, requests, rejectRefresh } = setup();
    rejectRefresh();
    store.items.set('planpal.auth', JSON.stringify(session(OWNER_A, `token-${OWNER_A}`, -60)));
    await identity.restore();
    expect(identity.snapshot.status).toBe('signedOut');
    expect(store.items.has('planpal.auth')).toBe(false);
    expect(requests.some((r) => r.url.startsWith('https://api.test/'))).toBe(false);
  });

  it('a recovery request keeps its PKCE verifier in secure storage and the link opens recovery', async () => {
    const { store, identity, requests } = setup();
    await identity.restore();
    await identity.requestRecovery('a@example.test');
    const recover = requests.find((r) => r.url.includes('/auth/v1/recover'));
    expect(recover?.url).toContain(`redirect_to=${encodeURIComponent('https://links.test.example/auth/recovery')}`);
    expect(recover?.body).toMatchObject({ email: 'a@example.test', code_challenge_method: 's256' });
    const verifiers = [...store.items].filter(([key]) => key.endsWith('-code-verifier') && key !== 'planpal.auth-flows-code-verifier');
    expect(verifiers.length).toBeGreaterThan(0);
    for (const [, value] of verifiers) expect(value).toMatch(/\/recovery"$/);
    expect(store.setItemAsync).toHaveBeenCalledWith(verifiers[0]?.[0], expect.any(String), {
      keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });

    await identity.completeLink({ code: 'emailed-pkce-code-1234' });
    const exchange = requests.find((r) => r.url.includes('grant_type=pkce'));
    expect(exchange?.body).toMatchObject({ auth_code: 'emailed-pkce-code-1234' });
    expect(identity.snapshot.status).toBe('recovering');
    expect(store.items.has('planpal.auth-code-verifier')).toBe(false);
    // Finishing (or cancelling) recovery signs out and leaves no verifier slot behind.
    await identity.updatePassword('a brand new password');
    expect(requests.some((r) => r.url.endsWith('/auth/v1/user'))).toBe(true);
    expect(store.items.size).toBe(0);
  });

  it('logout removes every secure item and asks the server to revoke this session', async () => {
    const { store, identity, requests } = setup();
    store.items.set('planpal.auth', JSON.stringify(session(OWNER_A)));
    await identity.restore();
    await identity.signOut();
    expect(store.items.size).toBe(0);
    expect(requests.at(-1)?.url).toBe('https://identity.test/auth/v1/logout?scope=local');
    expect(identity.snapshot.status).toBe('signedOut');
  });
});
