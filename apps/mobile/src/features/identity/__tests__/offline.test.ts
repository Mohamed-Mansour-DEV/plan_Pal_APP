import { Platform } from 'react-native';

import { connection } from '../../offline/connection';
import { OfflineStore } from '../../offline/store';
import { OFFLINE_LAUNCH_MS } from '../identity';
import { createNativeIdentity } from '../runtime';
import { config, createTestIdentity, MemorySecureStore, OWNER_A, OWNER_B, session } from './fakes';

const draft = { title: 'A private draft' };
const offlineKeys = (store: MemorySecureStore) => [...store.items.keys()].filter((key) => key.startsWith('planpal.offline.'));

/** The real supabase-js client over a network that can be switched off. */
function real(expiresIn: number) {
  connection.reset();
  const store = new MemorySecureStore();
  store.items.set('planpal.auth', JSON.stringify(session(OWNER_A, `token-${OWNER_A}`, expiresIn)));
  const network = { up: false, refresh: 'ok' as 'ok' | 'rejected' };
  const sent: { url: string; token: string | null }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const identity = createNativeIdentity(config, store, async (input, init) => {
    const url = String(input);
    if (!network.up) throw new TypeError('Network request failed');
    sent.push({ url, token: new Headers(init?.headers).get('Authorization') });
    if (!url.includes('/auth/v1/token')) return json(200, { ok: true });
    return network.refresh === 'ok'
      ? json(200, session(OWNER_A, 'token-refreshed'))
      : json(400, { error: 'invalid_grant', error_description: 'Refresh Token Not Found', code: 'refresh_token_not_found' });
  });
  const toApi = () => sent.filter((request) => request.url.startsWith(config.apiUrl));
  return { store, network, sent, toApi, identity };
}

async function launchOffline(test: ReturnType<typeof real>) {
  const restoring = test.identity.restore();
  await jest.advanceTimersByTimeAsync(OFFLINE_LAUNCH_MS);
  await restoring;
}

describe(`offline identity (${Platform.OS})`, () => {
  afterEach(() => {
    jest.useRealTimers();
    connection.reset();
  });

  it('a cold launch offline with an expired token opens the account, sends nothing and keeps the draft', async () => {
    jest.useFakeTimers();
    const test = real(-60);
    const { identity, store, network } = test;
    // Saved by an earlier run of the app.
    await new OfflineStore(store).open(OWNER_A).write('draft', draft);
    await launchOffline(test);
    expect(identity.snapshot).toMatchObject({ status: 'signedIn', session: { user: { id: OWNER_A } } });
    expect(connection.state.online).toBe(false);
    await expect(identity.request('/api/v1/tasks')).rejects.toBeInstanceOf(TypeError);
    // The SDK gives up after about 30 seconds. That is still not a sign-out.
    await jest.advanceTimersByTimeAsync(60_000);
    expect(identity.snapshot.status).toBe('signedIn');
    expect((await identity.offline!.scope!.read('draft'))?.data).toEqual(draft);

    network.up = true;
    // The check that runs every few seconds finds it; nobody has to press anything.
    connection.setProbe(() => identity.resume());
    await jest.advanceTimersByTimeAsync(30_000);
    expect(connection.state).toEqual({ online: true, reconnects: 1 });
    expect(new Set(test.toApi().map((request) => request.token))).toEqual(new Set(['Bearer token-refreshed']));
    expect((await identity.offline!.scope!.read('draft'))?.data).toEqual(draft);
    await identity.setForeground(false);
  });

  it('a session rejected after the connection returns is signed out and leaves no offline data', async () => {
    jest.useFakeTimers();
    const test = real(-60);
    const { identity, store, network } = test;
    await launchOffline(test);
    await identity.offline!.scope!.write('draft', draft);
    await jest.advanceTimersByTimeAsync(60_000);
    network.up = true;
    network.refresh = 'rejected';
    const back = identity.resume();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(await back).toBe(false);
    await identity.offline!.idle();
    expect(identity.snapshot.status).toBe('signedOut');
    expect(offlineKeys(store)).toEqual([]);
    expect(test.toApi()).toEqual([]);
    await identity.setForeground(false);
  });

  it('a token that expires while the app is open is refreshed before the request, never sent stale', async () => {
    const test = real(3600);
    test.network.up = true;
    await test.identity.restore();
    test.sent.length = 0;
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 2 * 60 * 60 * 1000);
    try {
      await test.identity.request('/api/v1/tasks');
    } finally {
      clock.mockRestore();
    }
    expect(test.toApi()).toEqual([{ url: 'https://api.test/api/v1/tasks', token: 'Bearer token-refreshed' }]);
  });

  it('losing the connection with a valid token keeps the account and the draft', async () => {
    const { identity, network } = real(3600);
    network.up = true;
    await identity.restore();
    await identity.offline!.scope!.write('draft', draft);
    network.up = false;
    await expect(identity.request('/api/v1/tasks')).rejects.toBeInstanceOf(TypeError);
    expect(identity.snapshot.status).toBe('signedIn');
    expect((await identity.offline!.scope!.read('draft'))?.data).toEqual(draft);
  });

  it.each([
    ['sign-out', async (test: ReturnType<typeof createTestIdentity>) => test.identity.signOut()],
    [
      'an API rejection',
      async (test: ReturnType<typeof createTestIdentity>) => {
        test.api.fetchImpl.mockResolvedValueOnce(new Response('{}', { status: 401 }));
        await test.identity.request('/api/v1/tasks').catch(() => undefined);
      },
    ],
    ['account deletion', (test: ReturnType<typeof createTestIdentity>) => test.identity.deleteAccount('correct horse battery', 'key-1')],
  ])('%s deletes the draft and saved lists, also offline', async (_name, end) => {
    const test = createTestIdentity({ stored: session(OWNER_A) });
    await test.identity.restore();
    const scope = test.identity.offline!.scope!;
    await scope.write('draft', draft);
    await scope.write('tasks', { items: [] });
    expect(offlineKeys(test.store).length).toBeGreaterThan(0);
    test.auth.signOutError = new Error('offline');
    await end(test);
    await test.identity.offline!.idle();
    expect(offlineKeys(test.store)).toEqual([]);
    expect(await scope.write('draft', draft)).toBe(false);
    expect(offlineKeys(test.store)).toEqual([]);
  });

  it('another account never sees the first account draft', async () => {
    const test = createTestIdentity({ stored: session(OWNER_A) });
    await test.identity.restore();
    await test.identity.offline!.scope!.write('draft', draft);
    // The SDK reports another user without a sign-out in between.
    test.auth.emit('SIGNED_IN', session(OWNER_B));
    const scope = test.identity.offline!.scope!;
    expect(scope.ownerId).toBe(OWNER_B);
    expect(await scope.read('draft')).toBeNull();
    expect([...test.store.items.values()].join()).not.toContain(draft.title);
  });

  it('a launch without any session clears data left behind', async () => {
    const test = createTestIdentity();
    test.store.items.set('planpal.offline.draft', '{"owner":"x"}');
    await test.identity.restore();
    expect(offlineKeys(test.store)).toEqual([]);
  });
});
