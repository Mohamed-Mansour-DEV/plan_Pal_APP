import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { connection } from '../offline/connection';
import type { OfflineScope } from '../offline/store';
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
    // While offline and on screen, look for the connection every few seconds. resume() refreshes first.
    const probe = () => identity.resume();
    connection.setProbe(probe);
    void identity.restore();
    // Re-check with the API when the app returns to the foreground, so a
    // session revoked elsewhere (sign-out, account deletion) stops at once.
    const subscription = AppState.addEventListener('change', (state) => {
      // resume() refreshes an access token that expired in the background before verifying it.
      connection.setProbe(state === 'active' ? probe : null);
      if (state === 'active') void identity.resume();
    });
    return () => {
      unsubscribe();
      connection.setProbe(null);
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

/** The signed-in account's offline storage, or null when there is none. */
export function useOfflineScope(): OfflineScope | null {
  return useContext(IdentityContext)?.identity?.offline?.scope ?? null;
}
