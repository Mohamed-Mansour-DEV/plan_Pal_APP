import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { recentPrimarySignIn } from '../../apps/api/src/modules/identity/auth.ts';

// DC-040 review: in-app deletion re-authenticates with the account password. That
// is only complete while password sign-in is the only way to get a session. This
// guard fails when a client starts calling another Supabase Auth sign-in method,
// so the change cannot ship without a matching re-authentication path.
const roots = ['apps/web/src', 'apps/mobile/src', 'apps/mobile/app'];

/** Supabase Auth calls that create a session or link another sign-in method. */
const ACCOUNT_RECOVERY_AND_SESSION = new Set([
  'signInWithPassword', 'signUp', 'signOut', 'getSession', 'onAuthStateChange', 'startAutoRefresh', 'stopAutoRefresh',
  'resetPasswordForEmail', 'updateUser', 'exchangeCodeForSession',
]);
/** Wrapper names of this app's own identity classes; not Supabase calls. */
const OWN_WRAPPERS = new Set(['signIn', 'requestRecovery', 'updatePassword']);

function sources(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name === 'node_modules' || name === '__tests__') continue;
    if (statSync(full).isDirectory()) files.push(...sources(full));
    else if (/\.(ts|tsx)$/.test(name)) files.push(full);
  }
  return files;
}

describe('DC-040 sign-in methods and re-authentication', () => {
  it('clients offer password sign-in only: no OAuth, magic link, OTP, SSO or anonymous sign-in', () => {
    const found = new Map();
    for (const root of roots) for (const file of sources(root)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/\bauth\??\.(\w+)\(/g)) {
        found.set(match[1], [...(found.get(match[1]) ?? []), file.replaceAll('\\', '/')]);
      }
    }
    const unknown = [...found].filter(([name]) => !ACCOUNT_RECOVERY_AND_SESSION.has(name) && !OWN_WRAPPERS.has(name));
    expect(unknown, 'A new Supabase Auth method needs a matching re-authentication path in account/erasure.ts, web and mobile; then add it here.').toEqual([]);
    expect(found.has('signInWithPassword')).toBe(true);
  });

  it('server re-authentication accepts only primary methods the clients can produce, and refuses federated sessions', () => {
    const now = 1_800_000_000;
    for (const method of ['oauth', 'sso/saml', 'anonymous', 'web3', 'token_refresh', 'recovery', 'mfa/totp']) {
      expect(recentPrimarySignIn({ amr: [{ method, timestamp: now }] }, now), method).toBe(false);
    }
    expect(recentPrimarySignIn({ amr: [{ method: 'password', timestamp: now }] }, now)).toBe(true);
  });
});
