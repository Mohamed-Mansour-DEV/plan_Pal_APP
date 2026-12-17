import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { IdentitySnapshot, NativeIdentity } from './identity';
import { getIdentity } from './runtime';

type IdentityContextValue = Readonly<{ identity: NativeIdentity | null; snapshot: IdentitySnapshot }>;

const UNCONFIGURED: IdentitySnapshot = { status: 'unconfigured', session: null, notice: null };
const IdentityContext = createContext<IdentityContextValue | null>(null);

export function IdentityProvider({ children }: { children: ReactNode }) {
  const [identity] = useState(getIdentity);
  const [snapshot, setSnapshot] = useState<IdentitySnapshot>(identity?.snapshot ?? UNCONFIGURED);
  useEffect(() => {
    if (!identity) return undefined;
    const unsubscribe = identity.subscribe(setSnapshot);
    void identity.setForeground(AppState.currentState === 'active');
    void identity.restore();
    // Re-check with the API when the app returns to the foreground, so a
    // session revoked elsewhere (sign-out, account deletion) stops at once.
    const subscription = AppState.addEventListener('change', (state) => {
      // resume() refreshes an access token that expired in the background before verifying it.
      if (state === 'active') void identity.resume();
    });
    return () => {
      unsubscribe();
      subscription.remove();
    };
  }, [identity]);
  return <IdentityContext.Provider value={{ identity, snapshot }}>{children}</IdentityContext.Provider>;
}

export function useIdentity() {
  const context = useContext(IdentityContext);
  if (!context) throw new Error('Identity provider is required.');
  return context;
}
