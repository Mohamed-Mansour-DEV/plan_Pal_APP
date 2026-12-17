export const draftPrefix = 'task-draft:';

export function clearTaskDrafts() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(draftPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage may be unavailable. Sign-out must still complete. */ }
}

/** The server remembers an idempotency key for at least 24 hours and may forget it after that; one hour of margin covers clock differences. */
export const KEY_LIFETIME_MS = 23 * 60 * 60 * 1000;

/** An earlier send too old for the server to recognise: sending it again could add a second task. */
export const tooOldToRetry = (attemptedAt: number | undefined, now = Date.now()) => attemptedAt !== undefined && now - attemptedAt > KEY_LIFETIME_MS;

/** The first task draft in this tab that was never added, for this account only. */
export function findNewTaskDraft(owner: string): { listId: string; title: string } | null {
  const prefix = draftPrefix + owner + ':new:';
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { task?: unknown; values?: { title?: unknown } } | null;
      // With a task the draft was added and only its priority is missing.
      if (draft?.values && !draft.task) return { listId: key.slice(prefix.length), title: typeof draft.values.title === 'string' ? draft.values.title.trim() : '' };
    }
  } catch { /* Storage may be unavailable. */ }
  return null;
}
