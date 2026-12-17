import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';

import { OfflineStore } from '../offline/store';
import { readIdentityConfig, type IdentityConfig } from './config';
import { NativeIdentity } from './identity';
import { createSecureAuthStorage, type SecureStoreApi } from './storage';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Builds the adapter around a real supabase-js client. Tests pass a store double and a fake network. */
export function createNativeIdentity(config: IdentityConfig, store?: SecureStoreApi, fetchImpl?: Fetch) {
  const storage = createSecureAuthStorage(store);
  const client = createClient(config.supabaseUrl, config.supabaseKey, {
    auth: {
      flowType: 'pkce',
      storage,
      storageKey: storage.storageKey,
      persistSession: true,
      autoRefreshToken: true,
      // Links arrive through Expo Router, not window.location.
      detectSessionInUrl: false,
    },
    ...(fetchImpl ? { global: { fetch: fetchImpl as typeof fetch } } : {}),
  });
  return new NativeIdentity(client.auth, storage, config, fetchImpl, new OfflineStore(store ?? SecureStore));
  // DC-040: re-authentication uses a second client with memory-only storage, so
  // the signed-in session in secure storage is never replaced.
  const reauthenticate = async (email: string, password: string) => {
    const memory = new Map<string, string>();
    const proof = createClient(config.supabaseUrl, config.supabaseKey, {
      auth: {
        storage: {
          getItem: (key: string) => memory.get(key) ?? null,
          setItem: (key: string, value: string) => { memory.set(key, value); },
          removeItem: (key: string) => { memory.delete(key); },
        },
        storageKey: 'planpal.reauth',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      ...(fetchImpl ? { global: { fetch: fetchImpl as typeof fetch } } : {}),
    });
    const result = await proof.auth.signInWithPassword({ email, password });
    const token = result.data.session?.access_token;
    if (result.error || !token) throw new Error('Re-authentication failed.');
    return token;
  };
  return new NativeIdentity(client.auth, storage, config, fetchImpl, reauthenticate);
}

let instance: NativeIdentity | null | undefined;

/**
 * Returns the app's single identity adapter, built from the owner's build
 * configuration, or null when the build has no identity settings.
 */
export function getIdentity(): NativeIdentity | null {
  if (instance !== undefined) return instance;
  const config = readIdentityConfig(Constants.expoConfig?.extra);
  instance = config ? createNativeIdentity(config) : null;
  const identity = instance;
  if (identity) {
    // Supabase's React Native guidance: refresh tokens only in the foreground.
    AppState.addEventListener('change', (state) => {
      void identity.setForeground(state === 'active');
    });
  }
  return instance;
}
