import { expect, it } from 'vitest';
import { createAuthStorage } from '../../apps/web/src/features/identity/storage.ts';
function memory() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,value), removeItem: key => values.delete(key) };
}
it('supports an email callback in another tab without sharing access or refresh tokens', () => {
  const shared = memory(); const first = createAuthStorage(memory(),shared,'planpal.auth');
  first.setItem('planpal.auth-code-verifier','temporary-pkce-proof');
  first.setItem('planpal.auth','private-session');
  const callback = createAuthStorage(memory(),shared,'planpal.auth');
  expect(callback.getItem('planpal.auth-code-verifier')).toBe('temporary-pkce-proof');
  expect(callback.getItem('planpal.auth')).toBeNull();
  expect(shared.getItem('planpal.auth')).toBeNull();
  callback.removeItem('planpal.auth-code-verifier');
  expect(first.getItem('planpal.auth-code-verifier')).toBeNull();
});
it('migrates a pending verifier and removes both session and pending proof on logout', () => {
  const tab = memory(); const shared = memory(); tab.setItem('planpal.auth-code-verifier','pending-proof');
  const storage = createAuthStorage(tab,shared,'planpal.auth');
  expect(storage.getItem('planpal.auth-code-verifier')).toBe('pending-proof');
  expect(tab.getItem('planpal.auth-code-verifier')).toBeNull();
  storage.setItem('planpal.auth','private-session'); storage.clear();
  expect(storage.getItem('planpal.auth')).toBeNull();
  expect(storage.getItem('planpal.auth-code-verifier')).toBeNull();
});
