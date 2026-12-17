import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

import { connection } from '../../offline/connection';
import { OfflineStore } from '../../offline/store';
import type { AuthApi } from '../identity';
import type { SecureStoreApi } from '../storage';

/** Test doubles for the Supabase boundary, the OS secure store and the API. */

export const OWNER_A = '10000000-0000-4000-8000-00000000000a';
export const OWNER_B = '10000000-0000-4000-8000-00000000000b';
export const config = Object.freeze({
  supabaseUrl: 'https://identity.test',
  supabaseKey: 'synthetic-publishable-key',
  apiUrl: 'https://api.test',
  linkDomain: 'links.test.example',
});

export function session(ownerId: string, token = `token-${ownerId}`, expiresIn = 3600): Session {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: token,
    refresh_token: `refresh-${token}`,
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: now + expiresIn,
    user: {
      id: ownerId,
      email: `${ownerId.slice(-1)}@example.test`,
      aud: 'authenticated',
      app_metadata: {},
      user_metadata: {},
      created_at: new Date(0).toISOString(),
    },
  };
}

export class MemorySecureStore implements SecureStoreApi {
  readonly AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 4 as SecureStoreApi['AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY'];
  readonly items = new Map<string, string>();
  readonly options: unknown[] = [];
  getItemAsync = jest.fn(async (key: string, options?: unknown) => {
    this.options.push(options);
    return this.items.get(key) ?? null;
  });
  setItemAsync = jest.fn(async (key: string, value: string, options?: unknown) => {
    this.options.push(options);
    this.items.set(key, value);
  });
  deleteItemAsync = jest.fn(async (key: string, options?: unknown) => {
    this.options.push(options);
    this.items.delete(key);
  });
}

type Listener = (event: AuthChangeEvent, session: Session | null) => void;

/** Mocks supabase-js auth at the adapter boundary. */
export class FakeAuth implements AuthApi {
  stored: Session | null = null;
  readonly listeners = new Set<Listener>();
  readonly accounts = new Map<string, { password: string; ownerId: string }>();
  readonly codes = new Map<string, { ownerId: string; recovery: boolean }>();
  signOutError: unknown = null;
  getSession = jest.fn(async () => ({ data: { session: this.stored }, error: null }));
  onAuthStateChange = jest.fn((callback: Listener) => {
    this.listeners.add(callback);
    return { data: { subscription: { unsubscribe: () => this.listeners.delete(callback) } } };
  });
  signInWithPassword = jest.fn(async ({ email, password }: { email: string; password: string }) => {
    const account = this.accounts.get(email);
    if (!account || account.password !== password) return { error: new Error('invalid') };
    this.emit('SIGNED_IN', session(account.ownerId));
    return { error: null };
  });
  signUp = jest.fn(async () => ({ error: null }));
  resetPasswordForEmail = jest.fn(async () => ({ error: null }));
  exchangeCodeForSession = jest.fn(async (code: string) => {
    const grant = this.codes.get(code);
    if (!grant) return { error: new Error('invalid grant') };
    this.codes.delete(code);
    this.emit(grant.recovery ? 'PASSWORD_RECOVERY' : 'SIGNED_IN', session(grant.ownerId, `token-recovery-${grant.ownerId}`));
    return { error: null };
  });
  updateUser = jest.fn(async () => ({ error: null }));
  signOut = jest.fn(async () => {
    this.emit('SIGNED_OUT', null);
    return { error: this.signOutError };
  });
  startAutoRefresh = jest.fn(async () => undefined);
  stopAutoRefresh = jest.fn(async () => undefined);

  emit(event: AuthChangeEvent, value: Session | null) {
    this.stored = value;
    for (const listener of this.listeners) listener(event, value);
  }
}

/** API double: answers /api/v1/identity/session by token and records every call. */
export function fakeApi(validTokens: Set<string>) {
  const calls: { url: string; authorization: string | null }[] = [];
  const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
    const authorization = new Headers(init?.headers).get('Authorization');
    calls.push({ url, authorization });
    const token = authorization?.replace(/^Bearer /, '') ?? '';
    if (!validTokens.has(token)) return new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } }), { status: 401 });
    if (url.endsWith('/api/v1/account/deletion')) {
      // DC-040 stand-in: the proof must be a fresh sign-in of the same owner; success revokes every token.
      const body = JSON.parse(String(init?.body)) as { reauthentication_token?: string; idempotency_key?: string };
      if (body.reauthentication_token !== `reauth-${token.replace(/^token-/, '')}` || !body.idempotency_key) {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Sign in again to delete your account.' } }), { status: 401 });
      }
      validTokens.clear();
      return new Response(JSON.stringify({ receipt_id: '30000000-0000-4000-8000-000000000001', state: 'completed', requested_at: '2026-12-16T10:00:00.000Z', completed_at: '2026-12-16T10:00:01.000Z' }), { status: 202 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  return { calls, fetchImpl };
}

/** A full adapter over the fakes, for screen and navigation tests. */
/** DC-040 stand-in for a fresh password sign-in: returns a proof token for the matching account. */
export function fakeReauthenticate(auth: FakeAuth) {
  return jest.fn(async (email: string, password: string) => {
    const account = auth.accounts.get(email);
    if (!account || account.password !== password) throw new Error('Invalid login credentials');
    return `reauth-${account.ownerId}`;
  });
}

export function createTestIdentity(options: { stored?: Session | null; valid?: string[]; linkDomain?: string | null } = {}) {
  // Imported lazily so jest.mock factories can call this helper.
  const { NativeIdentity } = jest.requireActual<typeof import('../identity')>('../identity');
  const { createSecureAuthStorage } = jest.requireActual<typeof import('../storage')>('../storage');
  const auth = new FakeAuth();
  auth.stored = options.stored ?? null;
  auth.accounts.set('a@example.test', { password: 'correct horse battery', ownerId: OWNER_A });
  auth.accounts.set('b@example.test', { password: 'another long secret', ownerId: OWNER_B });
  const store = new MemorySecureStore();
  connection.reset();
  const api = fakeApi(new Set(options.valid ?? [`token-${OWNER_A}`, `token-${OWNER_B}`]));
  const identity = new NativeIdentity(
    auth,
    createSecureAuthStorage(store),
    { ...config, linkDomain: options.linkDomain === undefined ? config.linkDomain : options.linkDomain },
    api.fetchImpl,
    new OfflineStore(store),
    fakeReauthenticate(auth),
  );
  return { identity, auth, store, api };
}
