type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function createAuthStorage(tab: Store, shared: Store, storageKey: string) {
  const verifierKey = `${storageKey}-code-verifier`;
  // Email links may open in a different tab. Share only the temporary PKCE
  // verifier; access/refresh tokens remain in the receiving tab's session store.
  const existing = tab.getItem(verifierKey);
  if (existing && !shared.getItem(verifierKey)) shared.setItem(verifierKey, existing);
  tab.removeItem(verifierKey);
  const target = (key: string) => key === verifierKey ? shared : tab;
  return {
    getItem(key: string) { return target(key).getItem(key); },
    setItem(key: string, value: string) { target(key).setItem(key, value); },
    removeItem(key: string) { target(key).removeItem(key); },
    clear() { tab.removeItem(storageKey); shared.removeItem(verifierKey); },
  };
}
