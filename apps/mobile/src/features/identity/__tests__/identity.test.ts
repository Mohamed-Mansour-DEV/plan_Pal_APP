import { Platform } from 'react-native';

import { NativeIdentity } from '../identity';
import { createSecureAuthStorage } from '../storage';
import { config, FakeAuth, fakeApi, fakeReauthenticate, MemorySecureStore, OWNER_A, OWNER_B, session } from './fakes';

function setup(options: { linkDomain?: string | null; valid?: string[] } = {}) {
  const auth = new FakeAuth();
  const store = new MemorySecureStore();
  const storage = createSecureAuthStorage(store);
  const valid = new Set(options.valid ?? [`token-${OWNER_A}`, `token-${OWNER_B}`]);
  const api = fakeApi(valid);
  const identity = new NativeIdentity(auth, storage, { ...config, linkDomain: options.linkDomain === undefined ? config.linkDomain : options.linkDomain }, api.fetchImpl);
  auth.accounts.set('a@example.test', { password: 'correct horse battery', ownerId: OWNER_A });
  auth.accounts.set('b@example.test', { password: 'another long secret', ownerId: OWNER_B });
  return { auth, store, storage, identity, api, valid };
}

describe(`native identity adapter (${Platform.OS})`, () => {
  it('cold launch restores a valid stored session and confirms it with the API', async () => {
    const { auth, identity, api } = setup();
    auth.stored = session(OWNER_A);
    await identity.restore();
    expect(identity.snapshot.status).toBe('signedIn');
    expect(identity.snapshot.session?.user.id).toBe(OWNER_A);
    expect(api.calls).toEqual([{ url: 'https://api.test/api/v1/identity/session', authorization: `Bearer token-${OWNER_A}` }]);
  });

  it('cold launch with no usable session stays signed out and never calls the API', async () => {
    const { identity, api } = setup();
    await identity.restore();
    expect(identity.snapshot.status).toBe('signedOut');
    expect(api.calls).toHaveLength(0);
  });

  it('a stored session the API rejects (expired or revoked) is signed out and erased', async () => {
    const { auth, identity, store, api } = setup({ valid: [] });
    auth.stored = session(OWNER_A);
    store.items.set('planpal.auth', JSON.stringify(auth.stored));
    await identity.restore();
    expect(api.calls).toHaveLength(1);
    expect(identity.snapshot).toMatchObject({ status: 'signedOut', session: null, notice: 'Your session has expired. Please sign in again.' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(store.items.size).toBe(0);
  });

  it('an expired session cannot reach the API again after a 401', async () => {
    const { auth, identity, api, valid } = setup();
    auth.stored = session(OWNER_A);
    await identity.restore();
    valid.clear();
    await expect(identity.account.request('/api/v1/tasks')).rejects.toThrow('Your session has expired');
    await expect(identity.account.request('/api/v1/tasks')).rejects.toThrow('Sign in to continue.');
    expect(api.calls).toHaveLength(2);
    expect(identity.snapshot.status).toBe('signedOut');
  });

  it('signs in with email and password and keeps a wrong password generic', async () => {
    const { identity } = setup();
    await identity.restore();
    await expect(identity.signIn('a@example.test', 'wrong')).rejects.toThrow('Unable to sign in. Check your email and password, or try again later.');
    await identity.signIn(' a@example.test ', 'correct horse battery');
    expect(identity.snapshot.status).toBe('signedIn');
  });

  it('logout clears cached account data, secure storage and blocks API access', async () => {
    const { auth, identity, store, api } = setup();
    await identity.restore();
    await identity.signIn('a@example.test', 'correct horse battery');
    identity.account.cache.set('tasks', ['secret task'], OWNER_A);
    store.items.set('planpal.auth-code-verifier', 'left-over');
    await identity.signOut();
    expect(identity.account.cache.get('tasks')).toBeUndefined();
    expect(identity.account.cache.size).toBe(0);
    expect(store.items.size).toBe(0);
    expect(identity.snapshot).toEqual({ status: 'signedOut', session: null, notice: null });
    const before = api.calls.length;
    await expect(identity.account.request('/api/v1/tasks')).rejects.toThrow('Sign in to continue.');
    expect(api.calls).toHaveLength(before);
    // Late SDK events cannot bring the session back after logout.
    auth.emit('TOKEN_REFRESHED', session(OWNER_A));
    expect(identity.snapshot.status).toBe('signedOut');
  });

  it('logout still clears the device when the server cannot be reached', async () => {
    const { auth, identity, store } = setup();
    await identity.restore();
    await identity.signIn('a@example.test', 'correct horse battery');
    auth.signOutError = new Error('offline');
    await identity.signOut();
    expect(store.items.size).toBe(0);
    expect(identity.snapshot.status).toBe('signedOut');
    expect(identity.snapshot.notice).toMatch('Server sign-out could not be confirmed');
  });

  it('switching accounts never shows the previous account data', async () => {
    const { identity, api } = setup();
    await identity.restore();
    await identity.signIn('a@example.test', 'correct horse battery');
    identity.account.cache.set('tasks', ['A private task'], OWNER_A);
    // A request for account A is still in flight when the person switches.
    let release: (value: Response) => void = () => undefined;
    api.fetchImpl.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
    const late = identity.account.request('/api/v1/tasks');
    await identity.signOut('Signed out. Sign in with the other account.');
    await identity.signIn('b@example.test', 'another long secret');
    release(new Response(JSON.stringify(['A private task']), { status: 200 }));
    await expect(late).rejects.toThrow();
    expect(identity.snapshot.session?.user.id).toBe(OWNER_B);
    expect(identity.account.cache.get('tasks')).toBeUndefined();
    // A value fetched for A cannot be stored for B either.
    identity.account.cache.set('tasks', ['A private task'], OWNER_A);
    expect(identity.account.cache.get('tasks')).toBeUndefined();
    expect(api.calls.at(-1)?.authorization).toBe(`Bearer token-${OWNER_B}`);
  });

  it('a session change to another user without logout also clears the cache', async () => {
    const { auth, identity } = setup();
    await identity.restore();
    await identity.signIn('a@example.test', 'correct horse battery');
    identity.account.cache.set('tasks', ['A private task'], OWNER_A);
    auth.emit('SIGNED_IN', session(OWNER_B));
    expect(identity.account.cache.get('tasks')).toBeUndefined();
    identity.account.cache.set('tasks', ['B task'], OWNER_B);
    // A token refresh for the same user keeps that user's cache.
    auth.emit('TOKEN_REFRESHED', session(OWNER_B, 'token-refreshed'));
    expect(identity.account.cache.get('tasks')).toEqual(['B task']);
  });

  it('requests recovery with the verified https link and never a custom scheme', async () => {
    const { auth, identity } = setup();
    await identity.restore();
    await identity.requestRecovery(' a@example.test ');
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('a@example.test', { redirectTo: 'https://links.test.example/auth/recovery' });
    await identity.signUp('new@example.test', 'a long enough password');
    expect(auth.signUp).toHaveBeenCalledWith({ email: 'new@example.test', password: 'a long enough password', options: { emailRedirectTo: 'https://links.test.example/sign-in' } });
  });

  it('refuses recovery when the owner has not configured a verified link domain', async () => {
    const { auth, identity } = setup({ linkDomain: null });
    await identity.restore();
    expect(identity.recoveryAvailable).toBe(false);
    await expect(identity.requestRecovery('a@example.test')).rejects.toThrow('not configured');
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('a recovery link opens a password-only session that cannot reach the API', async () => {
    const { auth, identity, store, api } = setup();
    await identity.restore();
    auth.codes.set('recovery-code-123', { ownerId: OWNER_A, recovery: true });
    await identity.completeLink({ code: 'recovery-code-123' });
    expect(identity.snapshot.status).toBe('recovering');
    await expect(identity.account.request('/api/v1/tasks')).rejects.toThrow('Sign in to continue.');
    expect(api.calls).toHaveLength(0);
    expect(store.items.get('planpal.auth-recovery')).toBe('1');
    await identity.updatePassword('a brand new password');
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'a brand new password' });
    expect(identity.snapshot).toMatchObject({ status: 'signedOut', notice: 'Password updated. Sign in with your new password.' });
    expect(store.items.size).toBe(0);
  });

  it('rejects invalid, replayed and provider-error recovery links without signing in', async () => {
    const { auth, identity } = setup();
    await identity.restore();
    auth.codes.set('recovery-code-123', { ownerId: OWNER_A, recovery: true });
    await expect(identity.completeLink({ code: 'x' })).rejects.toThrow('invalid or has expired');
    await expect(identity.completeLink({ code: 'bad code with spaces' })).rejects.toThrow('invalid or has expired');
    await expect(identity.completeLink({ error: 'access_denied', code: 'recovery-code-123' })).rejects.toThrow('invalid or has expired');
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    await identity.completeLink({ code: 'recovery-code-123' });
    await identity.signOut();
    await expect(identity.completeLink({ code: 'recovery-code-123' })).rejects.toThrow('invalid or has expired');
    expect(identity.snapshot.status).toBe('signedOut');
  });

  it('an unfinished recovery session is not restored as a sign-in on cold launch', async () => {
    const first = setup();
    await first.identity.restore();
    first.auth.codes.set('recovery-code-123', { ownerId: OWNER_A, recovery: true });
    await first.identity.completeLink({ code: 'recovery-code-123' });
    // The app is killed; the next launch reads the same secure store.
    const auth = new FakeAuth();
    auth.stored = first.auth.stored;
    const relaunched = new NativeIdentity(auth, createSecureAuthStorage(first.store), config, first.api.fetchImpl);
    await relaunched.restore();
    expect(relaunched.snapshot).toMatchObject({ status: 'signedOut', notice: 'Password reset was not finished. Open the reset link again.' });
    expect(first.store.items.size).toBe(0);
  });

  it('refreshes tokens only while the app is in the foreground', async () => {
    const { auth, identity } = setup();
    await identity.setForeground(true);
    await identity.setForeground(false);
    expect(auth.startAutoRefresh).toHaveBeenCalledTimes(1);
    expect(auth.stopAutoRefresh).toHaveBeenCalledTimes(1);
  });
  it('DC-040 account deletion needs a signed-in account and a configured re-authentication', async () => {
    const { auth, identity, api } = setup();
    await expect(identity.deleteAccount('correct horse battery', 'key-1')).rejects.toThrow('Sign in again to delete your account.');
    auth.stored = session(OWNER_A);
    await identity.restore();
    await expect(identity.deleteAccount('correct horse battery', 'key-1')).rejects.toThrow('Account deletion is unavailable right now. Nothing was deleted. Try again later.');
    expect(api.calls.filter((call) => call.url.endsWith('/account/deletion'))).toHaveLength(0);
    expect(identity.snapshot.status).toBe('signedIn');
  });

  it('DC-040 account deletion sends the fresh proof once and signs this device out', async () => {
    const auth = new FakeAuth();
    const store = new MemorySecureStore();
    const api = fakeApi(new Set([`token-${OWNER_A}`]));
    auth.accounts.set('a@example.test', { password: 'correct horse battery', ownerId: OWNER_A });
    const reauthenticate = fakeReauthenticate(auth);
    const identity = new NativeIdentity(auth, createSecureAuthStorage(store), config, api.fetchImpl, reauthenticate);
    auth.stored = session(OWNER_A);
    store.items.set('planpal.auth', JSON.stringify(auth.stored));
    await identity.restore();
    await expect(identity.deleteAccount('correct horse battery', 'key-1')).resolves.toBe('completed');
    expect(reauthenticate).toHaveBeenCalledWith('a@example.test', 'correct horse battery');
    const deletion = api.fetchImpl.mock.calls.find(([url]) => url.endsWith('/api/v1/account/deletion'));
    expect(JSON.parse(String(deletion?.[1]?.body))).toEqual({ reauthentication_token: `reauth-${OWNER_A}`, idempotency_key: 'key-1' });
    expect(identity.snapshot).toMatchObject({ status: 'signedOut', session: null });
    expect(store.items.size).toBe(0);
  });
});
