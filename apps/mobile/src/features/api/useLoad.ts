import { useCallback, useEffect, useRef, useState } from 'react';

import { describeError } from './errors';

export type Loaded<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/**
 * Loads once per `key` and again on `reload`. While reloading, data already on
 * screen stays visible. A late answer after unmount or a key change is ignored.
 */
export function useLoad<T>(load: (() => Promise<T>) | null, key: string) {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const current = loadRef.current;
    if (!current) {
      setState({ status: 'error', message: 'Sign in to continue.' });
      return undefined;
    }
    let live = true;
    setState((previous) => (previous.status === 'ready' ? previous : { status: 'loading' }));
    current().then(
      (data) => {
        if (live) setState({ status: 'ready', data });
      },
      (error: unknown) => {
        if (live) setState({ status: 'error', message: describeError(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  return { state, reload };
}
