import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { AccountSession } from './session';
import { authClient, authEvents } from './client';

type IdentityState = { session: Session | null; account: AccountSession; recovering: boolean };
/** A fresh session, or null when the provider ended it. An unreachable provider is a lost connection, not a sign-out. */
async function refreshSession() {
  if (!authClient) return null;
  const { data, error } = await authClient.auth.getSession();
  if (error?.name === 'AuthRetryableFetchError') throw new TypeError('The identity provider could not be reached.');
  return data.session;
}

const IdentityContext = createContext<IdentityState | null>(null);

export function IdentityProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [account] = useState(() => new AccountSession(cache, setSession, refreshSession));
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
