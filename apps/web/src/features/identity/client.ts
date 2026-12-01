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
authClient?.auth.onAuthStateChange((event, session) => { authEvents.accept(event, session); });
