import { expect, it } from 'vitest';
import { signOutOnDevice } from '../../apps/web/src/features/identity/logout.ts';

it('does not erase a new login when an older logout finishes late', async () => {
  const storage = new Map([['session','old-token'],['proof','old-proof']]);
  let complete;
  const oldLogout = signOutOnDevice({ async signOut({ scope }) {
    expect(scope).toBe('local'); storage.delete('session');
    return new Promise(resolve => { complete = resolve; });
  } }, () => storage.delete('proof'));
  expect(storage.has('proof')).toBe(false);
  storage.set('session','new-token');
  complete({error:null}); await oldLogout;
  expect(storage.get('session')).toBe('new-token');
});
it('reports revocation failure without overwriting a newer session', async () => {
  const storage = new Map([['session','old-token']]);
  let complete;
  const oldLogout = signOutOnDevice({ async signOut() {
    storage.delete('session'); return new Promise(resolve => { complete = resolve; });
  } }, () => {});
  storage.set('session','new-token'); complete({error:new Error('synthetic offline failure')});
  await expect(oldLogout).rejects.toThrow('could not be confirmed');
  expect(storage.get('session')).toBe('new-token');
});
