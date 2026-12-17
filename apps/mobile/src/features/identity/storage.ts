import * as SecureStore from 'expo-secure-store';

/** The part of expo-secure-store the adapter uses; tests pass an in-memory double. */
export type SecureStoreApi = Pick<typeof SecureStore, 'getItemAsync' | 'setItemAsync' | 'deleteItemAsync'> & {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: SecureStore.KeychainAccessibilityConstant;
};

export const AUTH_STORAGE_KEY = 'planpal.auth';

/**
 * Supabase session storage backed by the iOS Keychain and Android Keystore.
 *
 * Items are readable after the first unlock so background token refresh works,
 * and THIS_DEVICE_ONLY keeps them out of iCloud Keychain and device migration.
 * Tokens never go to AsyncStorage or plain files.
 */
export function createSecureAuthStorage(store: SecureStoreApi = SecureStore, storageKey = AUTH_STORAGE_KEY) {
  const options = { keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  // supabase-js writes the session, the user (in some modes) and PKCE
  // verifiers: a legacy fixed key plus per-flow slots listed in an index.
  // The adapter adds a marker while a recovery session is unfinished.
  const recoveryKey = `${storageKey}-recovery`;
  const flowIndexKey = `${storageKey}-flows-code-verifier`;
  const fixed = [storageKey, `${storageKey}-code-verifier`, `${storageKey}-user`, recoveryKey, flowIndexKey];
  const flowKey = (flowId: string) => `${storageKey}-flow-${flowId}-code-verifier`;
  const FLOW_ID = /^[A-Za-z0-9_-]{8,64}$/;
  const check = (key: string) => {
    const flow = key.startsWith(`${storageKey}-flow-`) && key.endsWith('-code-verifier')
      ? key.slice(`${storageKey}-flow-`.length, -'-code-verifier'.length)
      : null;
    if (!fixed.includes(key) && !(flow !== null && FLOW_ID.test(flow))) throw new Error('Unexpected identity storage key.');
  };
  async function flowKeys() {
    try {
      const index = JSON.parse((await store.getItemAsync(flowIndexKey, options)) ?? '[]') as unknown;
      return Array.isArray(index) ? index.filter((id): id is string => typeof id === 'string' && FLOW_ID.test(id)).map(flowKey) : [];
    } catch {
      return [];
    }
  }
  return {
    storageKey,
    recoveryKey,
    async getItem(key: string) {
      check(key);
      return store.getItemAsync(key, options);
    },
    async setItem(key: string, value: string) {
      check(key);
      await store.setItemAsync(key, value, options);
    },
    async removeItem(key: string) {
      check(key);
      await store.deleteItemAsync(key, options);
    },
    /** Removes every identity item, including pending PKCE verifiers. */
    async clear() {
      const keys = [...(await flowKeys()), ...fixed];
      await Promise.all(keys.map((key) => store.deleteItemAsync(key, options)));
    },
  };
}

export type SecureAuthStorage = ReturnType<typeof createSecureAuthStorage>;
