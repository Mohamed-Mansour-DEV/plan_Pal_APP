import { useMemo } from 'react';

import { useIdentity } from '../identity/IdentityProvider';
import { createApi, type Api } from './client';

/** The typed API for the signed-in account, or null before sign-in. Screens never see the token. */
export function useApi(): Api | null {
  const { identity } = useIdentity();
  return useMemo(() => (identity ? createApi((path, init) => identity.account.request(path, init)) : null), [identity]);
}
