import type { Api } from '../api/client';
import { describeError } from '../api/errors';
import type { Quadrant, Task, TaskInput } from '../api/types';
import { ApiError, SessionExpiredError } from '../identity/session';
import { newIdempotencyKey } from '../planner/time';

/** The one unsent task kept on the device: text only, plus what is needed to retry safely. */
export type TaskDraft = Readonly<{
  title: string;
  notes: string;
  duration: string;
  deadline?: string;
  priority?: Quadrant | null;
  goal_id?: string;
  list_id?: string;
  consequence?: string;
  /** Sent with the task. The server adds at most one task per key. */
  key: string;
  /** When this draft was last sent without a clear answer. Null: never, or the server refused it. */
  attemptedAt: number | null;
}>;

/** The server remembers a key for at least 24 hours and may forget it after that. One hour of margin covers clock differences. */
export const KEY_LIFETIME_MS = 23 * 60 * 60 * 1000;

export const emptyDraft = (): TaskDraft => ({ title: '', notes: '', duration: '', key: newIdempotencyKey(), attemptedAt: null });

export const hasText = (draft: TaskDraft) => [draft.title, draft.notes, draft.duration, draft.priority ?? '', draft.deadline ?? '', draft.consequence ?? '', draft.list_id ?? '', draft.goal_id ?? ''].some((text) => text.trim() !== '');

/** Accepts only the stored shape; anything else is treated as no draft. */
export function readDraft(data: unknown): TaskDraft | null {
  if (typeof data !== 'object' || data === null) return null;
  const value = data as Record<string, unknown>;
  const texts = [value['title'], value['notes'], value['duration'], value['key']];
  if (texts.some((text) => typeof text !== 'string') || value['key'] === '') return null;
  const attemptedAt = value['attemptedAt'];
  if (attemptedAt !== null && typeof attemptedAt !== 'number') return null;
  const context = Object.fromEntries(['goal_id','list_id','consequence'].filter(k => typeof value[k] === 'string').map(k => [k, value[k]]));
  const q = value['priority'];
  return { ...context, ...(q === 'Q1' || q === 'Q2' || q === 'Q3' || q === 'Q4' ? { priority: q } : {}), ...(typeof value['deadline'] === 'string' ? { deadline: value['deadline'] } : {}), title: value['title'] as string, notes: value['notes'] as string, duration: value['duration'] as string, key: value['key'] as string, attemptedAt };
}

/** The earlier send is too old for the server to recognise, so a retry could add a second task. */
export const needsReview = (draft: TaskDraft, now = Date.now()) => draft.attemptedAt !== null && now - draft.attemptedAt > KEY_LIFETIME_MS;

export type SubmitResult =
  | { kind: 'added'; task: Task }
  /** No clear answer. The draft stays, and sending it again with the same key is safe. */
  | { kind: 'unconfirmed' }
  /** The earlier version of this draft is already a task, or may be: the person decides. */
  | { kind: 'review' }
  | { kind: 'rejected'; message: string };

/**
 * Sends a draft the person chose to add. `remember` saves the attempt before the request leaves, so
 * even if the app closes before the answer arrives, the next try uses the same key.
 */
export async function submitDraft(
  api: Pick<Api, 'createTask'>,
  draft: TaskDraft,
  input: TaskInput,
  remember: (attemptedAt: number | null) => Promise<unknown>,
  now: () => number = Date.now,
): Promise<SubmitResult> {
  if (needsReview(draft, now())) return { kind: 'review' };
  // The first unconfirmed send decides how old the key is, so later tries keep its time.
  await remember(draft.attemptedAt ?? now());
  try {
    const task = await api.createTask(input, draft.key);
    return { kind: 'added', task };
  } catch (error) {
    if (error instanceof SessionExpiredError) return { kind: 'rejected', message: error.message };
    if (error instanceof ApiError && error.code === 'IDEMPOTENCY_KEY_REUSED') return { kind: 'review' };
    // Anything but a clear refusal may have been saved: no answer, a broken answer or a server fault.
    if (!(error instanceof ApiError) || error.status >= 500) return { kind: 'unconfirmed' };
    await remember(draft.attemptedAt);
    return { kind: 'rejected', message: describeError(error) };
  }
}
