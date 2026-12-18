import { useCallback, useEffect, useRef, useState } from 'react';

import { useOfflineScope } from '../identity/IdentityProvider';
import { useConnection } from '../offline/connection';
import type { SavedFormat } from '../offline/saved';
import { describeError } from './errors';

/** `savedAt` is null for a live answer. Otherwise it is when the data was last known to be right. */
export type Loaded<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T; savedAt: number | null };

/** A slow first answer is replaced by the saved copy after this long, until it arrives. */
const SAVED_COPY_DELAY_MS = 3_000;

/**
 * Loads once per `key` and again on `reload` and when the connection returns. While reloading, data
 * already on screen stays visible. A late answer after unmount or a key change is ignored.
 *
 * Without a connection the data stays too, marked with the time it was loaded. With `saved`, the last
 * live answer is kept on the device so a list is still readable after the app was closed (DC-039).
 */
export function useLoad<T>(
  load: (() => Promise<T>) | null,
  key: string,
  options: { saved?: SavedFormat<T>; /** False for a screen with a form: new data would replace what was typed. */ refreshOnReconnect?: boolean } = {},
) {
  const { refreshOnReconnect = true } = options;
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { reconnects } = useConnection();
  const scope = useOfflineScope();
  const latest = useRef({ load, scope, saved: options.saved, state });
  latest.current = { load, scope, saved: options.saved, state };
  const loadedAt = useRef(0);

  useEffect(() => {
    const { load: current, scope: owner, saved } = latest.current;
    if (!current) {
      setState({ status: 'error', message: 'Sign in to continue.' });
      return undefined;
    }
    let live = true;
    let finished = false;
    async function showSaved() {
      const copy = saved && owner ? await owner.read(saved.name) : null;
      const data = copy && saved ? saved.unpack(copy.data, copy.savedAt) : null;
      if (!copy || data === null) return false;
      if (live && !finished) setState((previous) => (previous.status === 'ready' ? previous : { status: 'ready', data, savedAt: copy.savedAt }));
      return true;
    }
    const timer = saved && owner ? setTimeout(() => void showSaved(), SAVED_COPY_DELAY_MS) : undefined;
    setState((previous) => (previous.status === 'ready' ? previous : { status: 'loading' }));
    current().then(
      (data) => {
        clearTimeout(timer);
        if (!live) return;
        finished = true;
        loadedAt.current = Date.now();
        setState({ status: 'ready', data, savedAt: null });
        if (saved && owner) void owner.write(saved.name, saved.pack(data));
      },
      async (error: unknown) => {
        clearTimeout(timer);
        if (!live) return;
        // A TypeError is a request without an answer: what we have is old, not wrong.
        if (error instanceof TypeError) {
          if (latest.current.state.status === 'ready') {
            setState((previous) => (previous.status === 'ready' ? { ...previous, savedAt: previous.savedAt ?? loadedAt.current } : previous));
            return;
          }
          if (await showSaved()) return;
        }
        if (live) setState({ status: 'error', message: describeError(error) });
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  const seen = useRef(reconnects);
  useEffect(() => {
    if (seen.current === reconnects) return;
    seen.current = reconnects;
    if (refreshOnReconnect || latest.current.state.status !== 'ready') reload();
  }, [reconnects, refreshOnReconnect, reload]);

  return { state, reload };
}
