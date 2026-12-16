import { ApiError } from '../../identity/session';
import { createApi } from '../client';
import { describeError, UnexpectedResponseError } from '../errors';
import { parseDuration, parseTitle } from '../../tasks/form';

const task = {
  id: 't1',
  owner_id: 'o1',
  version: 3,
  title: 'Write report',
  notes: '',
  duration_minutes: 30,
  due_at: null,
  goal_id: null,
  consequence: null,
  list_id: 'l1',
  status: 'open',
  classification_status: 'classified',
  created_at: '2026-12-16T10:00:00Z',
  updated_at: '2026-12-16T10:00:00Z',
  completed_at: null,
};
const classification = {
  task_id: 't1',
  important: true,
  urgent: false,
  quadrant: 'Q2',
  state: 'classified',
  explanation: 'Important, not urgent.',
  stale: false,
  important_lock: false,
  urgent_lock: false,
};

function recorder(answer: unknown) {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const request = async (path: string, init?: RequestInit) => {
    calls.push(init === undefined ? { path } : { path, init });
    return answer;
  };
  return { calls, api: createApi(request) };
}

describe('native API client', () => {
  it('lists open tasks with the query in the URL', async () => {
    const { calls, api } = recorder({ items: [task], nextCursor: null });
    const page = await api.listTasks({ status: 'open', limit: 50 });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
    expect(calls[0]?.path).toBe('/api/v1/tasks?status=open&limit=50');
  });

  it('rejects a response that is not a task page', async () => {
    const { api } = recorder({ ok: true });
    await expect(api.listTasks()).rejects.toBeInstanceOf(UnexpectedResponseError);
  });

  it('creates a task with a JSON body', async () => {
    const { calls, api } = recorder(task);
    await api.createTask({ title: 'Write report', duration_minutes: 30 });
    expect(calls[0]?.path).toBe('/api/v1/tasks');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ title: 'Write report', duration_minutes: 30 });
  });

  it('sends the expected version when changing, prioritising and deleting', async () => {
    const patch = recorder(task);
    await patch.api.patchTask('t1', 3, { status: 'completed' });
    expect(JSON.parse(String(patch.calls[0]?.init?.body))).toEqual({ expected_version: 3, status: 'completed' });

    const priority = recorder(classification);
    await priority.api.setPriority('t1', 3, 'Q1');
    expect(priority.calls[0]?.path).toBe('/api/v1/tasks/t1/priority');
    expect(JSON.parse(String(priority.calls[0]?.init?.body))).toEqual({ expected_version: 3, quadrant: 'Q1' });

    const del = recorder(null);
    await del.api.deleteTask('t1', 3);
    expect(del.calls[0]?.path).toBe('/api/v1/tasks/t1?expected_version=3');
    expect(del.calls[0]?.init?.method).toBe('DELETE');
  });

  it('reads a task detail with its classification and no block', async () => {
    const { api } = recorder({ task, classification, block: null });
    const detail = await api.getTask('t1');
    expect(detail.task.title).toBe('Write report');
    expect(detail.classification.quadrant).toBe('Q2');
    expect(detail.block).toBeNull();
  });
});

describe('error text', () => {
  it('explains a version conflict in plain words', () => {
    expect(describeError(new ApiError('conflict', 409, 'VERSION_CONFLICT', null))).toMatch(/changed somewhere else/);
  });

  it('explains a missing connection', () => {
    expect(describeError(new TypeError('Network request failed'))).toMatch(/No connection/);
  });

  it('never leaks unknown error text', () => {
    expect(describeError(new Error('token abc123'))).toBe('Something went wrong. Try again.');
  });
});

describe('form parsing', () => {
  it('accepts an empty duration and a valid one', () => {
    expect(parseDuration('')).toEqual({ ok: true, value: null });
    expect(parseDuration(' 45 ')).toEqual({ ok: true, value: 45 });
  });

  it('rejects durations outside 15 to 480 and non-numbers', () => {
    expect(parseDuration('10').ok).toBe(false);
    expect(parseDuration('481').ok).toBe(false);
    expect(parseDuration('1.5').ok).toBe(false);
  });

  it('requires a title', () => {
    expect(parseTitle('   ').ok).toBe(false);
    expect(parseTitle(' Pay rent ')).toEqual({ ok: true, value: 'Pay rent' });
  });
});
