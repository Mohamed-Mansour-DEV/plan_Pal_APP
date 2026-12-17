export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

export const DURATION_MIN = 15;
export const DURATION_MAX = 480;
/** The contract's limit for a task title. */
export const TITLE_MAX = 120;

/** Empty means "no duration yet". Otherwise whole minutes within the contract range. */
export function parseDuration(text: string): Parsed<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: `Duration must be whole minutes, ${DURATION_MIN} to ${DURATION_MAX}.` };
  const minutes = Number(trimmed);
  if (minutes < DURATION_MIN || minutes > DURATION_MAX) {
    return { ok: false, message: `Duration must be ${DURATION_MIN} to ${DURATION_MAX} minutes.` };
  }
  return { ok: true, value: minutes };
}

export function parseTitle(text: string): Parsed<string> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, message: 'Give the task a title.' };
  if ([...trimmed].length > TITLE_MAX) return { ok: false, message: `Keep the title to ${TITLE_MAX} characters or fewer.` };
  return { ok: true, value: trimmed };
}
