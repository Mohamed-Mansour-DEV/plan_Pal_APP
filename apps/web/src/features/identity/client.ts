import { createClient } from '@supabase/supabase-js';
import { AuthEvents } from './events';
import { createAuthStorage } from './storage';
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
export const authStorageKey = 'planpal.auth';
export const authStorage = createAuthStorage(window.sessionStorage, window.localStorage, authStorageKey);
export const authClient = url && key ? createClient(url, key, {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true,
    detectSessionInUrl: true, storage: authStorage, storageKey: authStorageKey },
}) : null;
export const authEvents = new AuthEvents();
/**
 * DC-040: proves a fresh password sign-in for a destructive request. A separate
 * client with in-memory storage, so the signed-in session is never replaced.
 */
export async function reauthenticate(email: string, password: string) {
  if (!url || !key) throw new Error('Sign-in is unavailable.');
  const memory = new Map<string, string>();
  const proof = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
    storageKey: 'planpal.reauth', storage: { getItem: k => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: k => { memory.delete(k); } } } });
  const result = await proof.auth.signInWithPassword({ email, password });
  const token = result.data.session?.access_token;
  if (result.error || !token) throw new Error('Re-authentication failed.');
  return token;
}
authClient?.auth.onAuthStateChange((event, session) => { authEvents.accept(event, session); });
