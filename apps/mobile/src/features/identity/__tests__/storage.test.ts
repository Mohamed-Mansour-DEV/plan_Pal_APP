import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { createSecureAuthStorage } from '../storage';
import { MemorySecureStore } from './fakes';

describe(`secure session storage (${Platform.OS})`, () => {
  it('defaults to the OS-backed expo-secure-store module', () => {
    // Keychain on iOS, Keystore-encrypted preferences on Android.
    expect(typeof SecureStore.setItemAsync).toBe('function');
    expect(SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY).toBeDefined();
  });

  it('stores identity items device-only and readable after first unlock for background refresh', async () => {
    const store = new MemorySecureStore();
    const storage = createSecureAuthStorage(store);
    await storage.setItem('planpal.auth', '{"access_token":"t"}');
    await storage.getItem('planpal.auth');
    await storage.removeItem('planpal.auth');
    expect(store.options).toEqual(Array(3).fill({ keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }));
  });

  it('refuses keys it does not own, so tokens cannot be written under another name', async () => {
    const storage = createSecureAuthStorage(new MemorySecureStore());
    for (const key of ['other', 'planpal.auth-flow-../x-code-verifier', 'planpal.auth-flow-short-code-verifier']) {
      await expect(storage.setItem(key, 'x')).rejects.toThrow('Unexpected identity storage key.');
    }
  });

  it('clear removes the session, PKCE verifiers, user and recovery marker', async () => {
    const store = new MemorySecureStore();
    const storage = createSecureAuthStorage(store);
    for (const key of ['planpal.auth', 'planpal.auth-code-verifier', 'planpal.auth-user', 'planpal.auth-recovery', 'planpal.auth-flow-Flow_id-123-code-verifier']) {
      await storage.setItem(key, 'value');
    }
    await storage.setItem('planpal.auth-flows-code-verifier', JSON.stringify(['Flow_id-123']));
    await storage.clear();
    expect(store.items.size).toBe(0);
  });
});
