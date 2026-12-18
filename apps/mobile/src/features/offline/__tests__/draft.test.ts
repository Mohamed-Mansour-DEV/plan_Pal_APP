import type { Task } from '../../api/types';
import { ApiError, SessionExpiredError } from '../../identity/session';
import { emptyDraft, KEY_LIFETIME_MS, needsReview, readDraft, submitDraft } from '../draft';

const NOW = 1_700_000_000_000;
const draft = { ...emptyDraft(), title: 'Buy milk' };
const input = { title: 'Buy milk' };
const error = (status: number, code: string) => new ApiError('failed', status, code, null);

function setup(outcome: () => Promise<unknown>) {
  const createTask = jest.fn<Promise<Task>, [unknown, string]>(() => outcome() as Promise<Task>);
  const remembered: (number | null)[] = [];
  return { createTask, remembered, remember: async (at: number | null) => void remembered.push(at) };
}

describe('sending a draft', () => {
  it('saves the attempt before the request leaves', async () => {
    const order: string[] = [];
    const createTask = async () => {
      order.push('send');
      return {} as Task;
    };
    await submitDraft({ createTask }, draft, input, async () => order.push('save'), () => NOW);
    expect(order).toEqual(['save', 'send']);
  });

  it.each([
    ['no answer', new TypeError('Network request failed')],
    ['a server fault', error(500, 'INTERNAL')],
    ['an answer that cannot be read', new SyntaxError('Unexpected end of JSON input')],
  ])('%s keeps the draft with the same key and the time of the first try', async (_name, failure) => {
    const test = setup(() => Promise.reject(failure));
    expect(await submitDraft(test, draft, input, test.remember, () => NOW)).toEqual({ kind: 'unconfirmed' });
    const again = { ...draft, attemptedAt: NOW };
    expect(await submitDraft(test, again, input, test.remember, () => NOW + 5_000)).toEqual({ kind: 'unconfirmed' });
    expect(test.remembered).toEqual([NOW, NOW]);
    expect(test.createTask.mock.calls.map((call) => call[1])).toEqual([draft.key, draft.key]);
  });

  it('a clear refusal is not remembered as an attempt', async () => {
    const test = setup(() => Promise.reject(error(422, 'VALIDATION_ERROR')));
    expect((await submitDraft(test, draft, input, test.remember, () => NOW)).kind).toBe('rejected');
    expect(test.remembered).toEqual([NOW, null]);
  });

  it('a draft changed after it was already added asks the person instead of adding it twice', async () => {
    const test = setup(() => Promise.reject(error(409, 'IDEMPOTENCY_KEY_REUSED')));
    expect(await submitDraft(test, draft, input, test.remember, () => NOW)).toEqual({ kind: 'review' });
  });

  it('a key the server may have forgotten is never sent again', async () => {
    const test = setup(() => Promise.resolve({}));
    const old = { ...draft, attemptedAt: NOW - KEY_LIFETIME_MS - 1 };
    expect(needsReview(old, NOW)).toBe(true);
    expect(await submitDraft(test, old, input, test.remember, () => NOW)).toEqual({ kind: 'review' });
    expect(test.createTask).not.toHaveBeenCalled();
  });

  it('an ended session is reported as such', async () => {
    const test = setup(() => Promise.reject(new SessionExpiredError()));
    expect((await submitDraft(test, draft, input, test.remember, () => NOW)).kind).toBe('rejected');
  });

  it('ignores a stored draft it does not recognise', () => {
    expect(readDraft(draft)).toEqual(draft);
    for (const bad of [null, 'text', {}, { ...draft, key: '' }, { ...draft, notes: 1 }, { ...draft, attemptedAt: 'now' }]) {
      expect(readDraft(bad)).toBeNull();
    }
  });
});
