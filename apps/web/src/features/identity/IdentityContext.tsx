import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { AccountSession } from './session';
import { authEvents } from './client';

type IdentityState = { session: Session | null; account: AccountSession; recovering: boolean };
const IdentityContext = createContext<IdentityState | null>(null);

export function IdentityProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [account] = useState(() => new AccountSession(cache, setSession));
  useEffect(() => {
    const unsubscribe = authEvents.subscribe((value, recovery) => {
      setRecovering(recovery);
      account.accept(value);
    });
    return () => { unsubscribe(); account.clear(); };
  }, [account]);
  return <IdentityContext.Provider value={{ session, account, recovering }}>{children}</IdentityContext.Provider>;
}

export function useIdentity() {
  const context = useContext(IdentityContext);
  if (!context) throw new Error('Identity provider is required.');
  return context;
}
