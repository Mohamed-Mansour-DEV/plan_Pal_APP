import { useCallback, useEffect, useRef, useState } from 'react';

import { useOfflineScope } from '../identity/IdentityProvider';
import { emptyDraft, hasText, readDraft, type TaskDraft } from './draft';

const SAVE_DELAY_MS = 400;

/** The unsent task: restored when the screen opens, saved shortly after each change, kept until added or discarded. */
export function useTaskDraft() {
  const scope = useOfflineScope();
  const [draft, setDraft] = useState<TaskDraft | null>(scope ? null : emptyDraft);
  /** True after a failed save, so the screen can warn instead of promising. */
  const [unsaved, setUnsaved] = useState(false);
  const latest = useRef<TaskDraft | null>(draft);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const live = useRef(true);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const value = latest.current;
    if (!scope || !value) return;
    if (!hasText(value)) return scope.remove('draft');
    const saved = await scope.write('draft', value);
    if (live.current) setUnsaved(!saved);
  }, [scope]);

  useEffect(() => {
    live.current = true;
    void scope?.read('draft').then((saved) => {
      if (!live.current || latest.current) return;
      latest.current = (saved && readDraft(saved.data)) ?? emptyDraft();
      setDraft(latest.current);
    });
    return () => {
      live.current = false;
      // Leaving the screen right after typing must not lose the last letters.
      if (timer.current !== undefined) void save();
    };
  }, [scope, save]);

  const change = useCallback(
    (fields: Partial<TaskDraft>) => {
      if (!latest.current) return;
      latest.current = { ...latest.current, ...fields };
      setDraft(latest.current);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
    },
    [save],
  );

  /** Saves at once and waits, so the attempt is on the device before the request leaves. */
  const remember = useCallback(
    async (attemptedAt: number | null) => {
      change({ attemptedAt });
      await save();
    },
    [change, save],
  );

  const clear = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    latest.current = emptyDraft();
    await scope?.remove('draft');
    if (live.current) setDraft(latest.current);
  }, [scope]);

  return { draft, unsaved, change, remember, clear, stored: scope !== null };
}
