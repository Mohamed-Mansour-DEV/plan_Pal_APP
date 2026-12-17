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
    await api.createTask({ title: 'Write report', duration_minutes: 30 }, 'task-key');
    expect(calls[0]?.path).toBe('/api/v1/tasks');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ title: 'Write report', duration_minutes: 30, idempotency_key: 'task-key' });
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

describe('planner calls', () => {
  it('reads the schedule for a range', async () => {
    const { calls, api } = recorder({ items: [], schedule_version: 7 });
    const page = await api.listSchedule({ from: '2026-12-16T00:00:00.000Z', to: '2026-12-22T23:59:59.999Z' });
    expect(page.schedule_version).toBe(7);
    expect(calls[0]?.path).toBe('/api/v1/schedule?from=2026-12-16T00%3A00%3A00.000Z&to=2026-12-22T23%3A59%3A59.999Z');
  });

  it('asks for a plan without saving it, then applies with a key', async () => {
    const proposal = { id: 'p1', version: 2, placements: [], unplaced: [], warnings: [], expires_at: '2026-12-17T00:00:00Z' };
    const plan = recorder(proposal);
    const got = await plan.api.proposePlan({ from: 'a', to: 'b', include_Q3: false, include_Q4: true });
    expect(got.id).toBe('p1');
    expect(JSON.parse(String(plan.calls[0]?.init?.body))).toEqual({ from: 'a', to: 'b', include_Q3: false, include_Q4: true, replan_task_ids: [] });

    const apply = recorder({});
    await apply.api.applyPlan(got, ['x'], 'key-123456789012');
    expect(apply.calls[0]?.path).toBe('/api/v1/plans/p1/apply');
    expect(JSON.parse(String(apply.calls[0]?.init?.body))).toEqual({
      expected_version: 2,
      selected_placement_ids: ['x'],
      idempotency_key: 'key-123456789012',
    });
  });

  it('rejects a plan response with no placements list', async () => {
    const { api } = recorder({ id: 'p1' });
    await expect(api.proposePlan({ from: 'a', to: 'b', include_Q3: false, include_Q4: false })).rejects.toBeInstanceOf(UnexpectedResponseError);
  });
});

describe('command calls', () => {
  const draft = { id: 'c1', version: 1, intent: 'create_task', payload: { title: 'Pay rent' }, candidates: [], clarification_questions: [], expires_at: '2026-12-17T00:00:00Z' };

  it('interprets text with the device timezone', async () => {
    const { calls, api } = recorder(draft);
    const got = await api.interpretCommand('Add pay rent', 'Europe/Istanbul');
    expect(got.intent).toBe('create_task');
    expect(calls[0]?.path).toBe('/api/v1/commands/interpret');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ text: 'Add pay rent', timezone_hint: 'Europe/Istanbul' });
  });

  it('patches with the draft version and confirms with a key', async () => {
    const patch = recorder({ ...draft, version: 2 });
    const patched = await patch.api.patchCommand(draft as never, { selected_task_id: 'x' });
    expect(patched.version).toBe(2);
    expect(JSON.parse(String(patch.calls[0]?.init?.body))).toEqual({ expected_version: 1, selected_task_id: 'x' });

    const confirm = recorder({ kind: 'unscheduled', task_id: 't' });
    const result = await confirm.api.confirmCommand(draft as never, 'key-123456789012');
    expect(result.kind).toBe('unscheduled');
    expect(confirm.calls[0]?.path).toBe('/api/v1/commands/c1/confirm');
    expect(JSON.parse(String(confirm.calls[0]?.init?.body))).toEqual({ expected_version: 1, idempotency_key: 'key-123456789012' });
  });

  it('treats a draft with no payload as needing clarification', async () => {
    const { api } = recorder({ ...draft, intent: null, payload: null, clarification_questions: [{ id: 'q', question: 'What?' }] });
    const got = await api.interpretCommand('hmm', 'UTC');
    expect(got.payload).toBeNull();
    expect(got.clarification_questions).toHaveLength(1);
  });

  it('rejects a response that is not a draft', async () => {
    const { api } = recorder({ ok: true });
    await expect(api.interpretCommand('x', 'UTC')).rejects.toBeInstanceOf(UnexpectedResponseError);
  });
});

describe('error text', () => {
  it('explains a version conflict in plain words', () => {
    expect(describeError(new ApiError('conflict', 409, 'VERSION_CONFLICT', null))).toMatch(/changed somewhere else/);
  });

  it('tells the user to start again when a suggestion is stale', () => {
    expect(describeError(new ApiError('stale', 409, 'STALE_PROPOSAL', null))).toMatch(/Start again/);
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
