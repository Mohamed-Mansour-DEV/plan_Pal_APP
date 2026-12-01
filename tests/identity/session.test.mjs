import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { AccountSession } from '../../apps/web/src/features/identity/session.ts';
const session = (id) => ({ user: { id }, access_token: `synthetic-token-${id}` });
afterEach(() => vi.unstubAllGlobals());
describe('DC-003 account state boundary', () => {
  it('clears query and mutation caches on account switch and logout', () => {
    const cache = new QueryClient(); const changed = vi.fn(); const account = new AccountSession(cache, changed);
    account.accept(session('a')); cache.setQueryData(['private'], 'a-private');
    cache.getMutationCache().build(cache, { mutationKey: ['private'] });
    account.accept(session('b'));
    expect(cache.getQueryCache().getAll()).toHaveLength(0); expect(cache.getMutationCache().getAll()).toHaveLength(0);
    cache.setQueryData(['b-private'], 'secret'); account.signOut();
    expect(cache.getQueryCache().getAll()).toHaveLength(0); expect(account.current).toBeNull();
    account.accept(session('b')); expect(account.current).toBeNull();
  });
  it('aborts outstanding work and rejects late responses across accounts', async () => {
    let resolve; let signal;
    vi.stubGlobal('fetch', vi.fn((_path, init) => { signal = init.signal; return new Promise(done => { resolve = done; }); }));
    const account = new AccountSession(new QueryClient(), () => {}); account.accept(session('a'));
    const pending = account.request('/api/v1/tasks'); account.accept(session('b'));
    expect(signal.aborted).toBe(true); resolve(new Response(JSON.stringify({ secret: 'a' })));
    await expect(pending).rejects.toThrow('Account changed');
  });
  it('clears private state on HTTP 401 and cannot override the current owner token', async () => {
    const fetcher = vi.fn(async () => new Response('{}', { status: 401 })); vi.stubGlobal('fetch', fetcher);
    const account = new AccountSession(new QueryClient(), () => {}); account.accept(session('a'));
    await expect(account.request('/api/v1/tasks', { headers: { authorization: 'attacker-token' } })).rejects.toThrow('expired');
    expect(fetcher.mock.calls[0][1].headers.get('authorization')).toBe('Bearer synthetic-token-a');
    expect(account.current).toBeNull();
  });
  it('rejects requests while signed out and external API paths', async () => {
    const account = new AccountSession(new QueryClient(), () => {});
    await expect(account.request('/api/v1/tasks')).rejects.toThrow('Sign in');
    account.accept(session('a')); await expect(account.request('https://evil.invalid')).rejects.toThrow('Invalid');
  });
});
