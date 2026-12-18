import { QueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountSession } from '../../apps/web/src/features/identity/session';
import { connection, ConnectionMonitor, PROBE_INTERVAL_MS } from '../../apps/web/src/features/offline/connection';
import { findNewTaskDraft, KEY_LIFETIME_MS, tooOldToRetry } from '../../apps/web/src/features/tasks/drafts';

const session = (id: string, token: string, expiresIn = 3600) =>
  ({ user: { id }, access_token: token, expires_at: Math.floor(Date.now() / 1000) + expiresIn }) as Session;
const storage = (items: Record<string, string>) => {
  const map = new Map(Object.entries(items));
  return { map, get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null, removeItem: (key: string) => void map.delete(key) };
};

describe('connection state (DC-039)', () => {
  it('follows real requests and keeps the time of the last answer', () => {
    const monitor = new ConnectionMonitor();
    const render = vi.fn();
    monitor.subscribe(render);
    monitor.answered(1_000);
    expect(render).not.toHaveBeenCalled();
    monitor.failed();
    monitor.failed();
    expect(monitor.state).toEqual({ online: false, answeredAt: 1_000, reconnects: 0 });
    monitor.answered(2_000);
    expect(monitor.state).toEqual({ online: true, answeredAt: 2_000, reconnects: 1 });
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('looks for the connection only while offline', async () => {
    vi.useFakeTimers();
    try {
      const monitor = new ConnectionMonitor();
      const probe = vi.fn(() => Promise.reject(new TypeError('offline')));
      monitor.setProbe(probe);
      await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 2);
      expect(probe).not.toHaveBeenCalled();
      monitor.lost();
      await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 2);
      expect(probe).toHaveBeenCalledTimes(2);
      monitor.setProbe(null);
      await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 2);
      expect(probe).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});

describe('one failed request (DC-039)', () => {
  it('is confirmed first: a single broken address never takes the app offline or reloads it', async () => {
    const monitor = new ConnectionMonitor();
    const render = vi.fn();
    monitor.subscribe(render);
    monitor.setProbe(async () => monitor.answered());
    for (let i = 0; i < 3; i++) { monitor.failed(); await monitor.check(); }
    expect(monitor.state).toMatchObject({ online: true, reconnects: 0 });
    expect(render).not.toHaveBeenCalled();
    monitor.setProbe(() => { monitor.failed(); return Promise.reject(new TypeError('Failed to fetch')); });
    monitor.failed();
    await vi.waitFor(() => expect(monitor.state.online).toBe(false));
    expect(render).toHaveBeenCalledTimes(1);
    monitor.setProbe(null);
  });
});

describe('requests around a lost connection (DC-039)', () => {
  const drafts = storage({ 'task-draft:a:new:': '{}' });
  beforeEach(() => { vi.stubGlobal('sessionStorage', drafts); connection.answered(); });
  afterEach(() => vi.unstubAllGlobals());

  it('an expired token is refreshed first and never sent', async () => {
    const calls: Headers[] = [];
    // A copy at call time: what was really sent, not what the request object holds afterwards.
    vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => { calls.push(new Headers(init.headers)); return new Response('{}'); });
    const account = new AccountSession(new QueryClient(), () => {}, async () => session('a', 'fresh'));
    account.accept(session('a', 'old', -1));
    await account.request('/api/v1/tasks');
    expect(calls).toHaveLength(1);
    const sent = calls[0]!;
    expect(sent.get('authorization')).toBe('Bearer fresh');
    // DC-047 next to DC-039: the one request that is sent carries its trace ID.
    expect(sent.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('an unreachable identity provider is offline, not a sign-out: the session and the draft stay', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const account = new AccountSession(new QueryClient(), () => {}, () => Promise.reject(new TypeError('unreachable')));
    account.accept(session('a', 'old', -1));
    await expect(account.request('/api/v1/tasks')).rejects.toBeInstanceOf(TypeError);
    expect(fetcher).not.toHaveBeenCalled();
    expect(account.current?.user.id).toBe('a');
    expect(connection.state.online).toBe(false);
    expect(drafts.map.size).toBe(1);
  });

  it('a failed request marks the app offline; a cancelled one does not', async () => {
    vi.stubGlobal('fetch', vi.fn((_path: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));
    const account = new AccountSession(new QueryClient(), () => {});
    account.accept(session('a', 'token'));
    const caller = new AbortController();
    const pending = account.request('/api/v1/tasks', { signal: caller.signal });
    caller.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(connection.state.online).toBe(true);
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(account.request('/api/v1/tasks')).rejects.toThrow('Failed to fetch');
    expect(connection.state.online).toBe(false);
  });
});

describe('the unsent task draft (DC-039)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('finds only this account\'s new-task draft, with the list it belongs to', () => {
    const value = (title: string, task?: object) => JSON.stringify({ task, values: { title } });
    vi.stubGlobal('sessionStorage', storage({
      'task-draft:b:new:': value('Other account'), 'task-draft:a:t1': value('An edit'),
      'task-draft:a:new:l0': value('Already added', { id: 't2' }), 'task-draft:a:new:l1': value(' Buy milk '),
    }));
    expect(findNewTaskDraft('a')).toEqual({ listId: 'l1', title: 'Buy milk' });
    expect(findNewTaskDraft('c')).toBeNull();
  });

  it('a key the server may have forgotten needs a decision', () => {
    expect(tooOldToRetry(undefined)).toBe(false);
    expect(tooOldToRetry(1_000, 1_000 + KEY_LIFETIME_MS)).toBe(false);
    expect(tooOldToRetry(1_000, 1_001 + KEY_LIFETIME_MS)).toBe(true);
  });
});
