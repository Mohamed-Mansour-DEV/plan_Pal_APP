import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Platform } from 'react-native';

import TabsLayout from '../../app/(tabs)/_layout';
import TodayScreen from '../../app/(tabs)/index';
import MatrixScreen from '../../app/(tabs)/matrix';
import PlanScreen from '../../app/(tabs)/plan';
import TasksScreen from '../../app/(tabs)/tasks';
import RootLayout from '../../app/_layout';
import RecoveryScreen from '../../app/auth/recovery';
import CommandScreen from '../../app/command';
import SettingsScreen from '../../app/settings';
import SignInScreen from '../../app/sign-in';
import NewTaskScreen from '../../app/task/new';
import type { NativeIdentity } from '../features/identity/identity';
import { createTestIdentity, OWNER_A, session } from '../features/identity/__tests__/fakes';
import { connection } from '../features/offline/connection';

let mockIdentity: NativeIdentity | null = null;
jest.mock('../features/identity/runtime', () => ({ getIdentity: () => mockIdentity }));

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': TodayScreen,
  '(tabs)/tasks': TasksScreen,
  '(tabs)/matrix': MatrixScreen,
  '(tabs)/plan': PlanScreen,
  'task/new': NewTaskScreen,
  command: CommandScreen,
  settings: SettingsScreen,
  'sign-in': SignInScreen,
  'auth/recovery': RecoveryScreen,
};

type Body = { title: string; idempotency_key: string };
type Row = Record<string, unknown> & { title: string };

/** A small server with the idempotency rule of POST /tasks, and a connection that can fail before or after the work. */
function setup() {
  const test = createTestIdentity({ stored: session(OWNER_A) });
  mockIdentity = test.identity;
  const row = (id: string, title: string): Row => ({ id, title, version: 1, notes: 'private notes', classification_status: 'queued', duration_minutes: null, due_at: null });
  const server = { network: 'up' as 'up' | 'down' | 'answer lost', tasks: [row('t1', 'Write report')], posts: [] as Body[] };
  const keys = new Map<string, Row>();
  test.api.fetchImpl.mockImplementation(async (url: string, init?: RequestInit) => {
    if (server.network === 'down') throw new TypeError('Network request failed');
    const answer = (status: number, body: unknown) => {
      if (server.network === 'answer lost') throw new TypeError('Network request failed');
      return new Response(JSON.stringify(body), { status });
    };
    if (init?.method === 'POST' && url.endsWith('/tasks')) {
      const body = JSON.parse(String(init.body)) as Body;
      server.posts.push(body);
      const known = keys.get(body.idempotency_key);
      if (known && known.title !== body.title) return answer(409, { error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'Used.' } });
      const task = known ?? row(`t${server.tasks.length + 1}`, body.title);
      if (!known) {
        keys.set(body.idempotency_key, task);
        server.tasks.push(task);
      }
      return answer(201, task);
    }
    if (url.endsWith('/priority')) return answer(200,{task_id:'t2',state:'classified',quadrant:'Q1'});
    if (url.includes('/schedule')) return answer(200, { items: [], schedule_version: 1 });
    if (url.includes('/tasks')) return answer(200, { items: server.tasks, nextCursor: null });
    return answer(200, { ok: true });
  });
  return { ...test, server, titles: () => server.tasks.map((task) => task.title) };
}

/** The next launch of the app on the same device. */
function relaunch(previous: ReturnType<typeof setup>) {
  const next = setup();
  for (const [key, value] of previous.store.items) next.store.items.set(key, value);
  return next;
}

const check = () => act(async () => void (await connection.check()));

/** The button of the task screen; the list behind it has one with the same name. */
const addButton = () => screen.getAllByRole('button', { name: 'Add task' }).at(-1)!;

/** A launch opens Today once the session is known; the person then opens Tasks. */
async function launchOnTasks() {
  await renderRouter(routes, { initialUrl: '/' });
  await screen.findByTestId('screen-today');
  await fireEvent.press(screen.getAllByLabelText('Tasks')[0]!);
}

async function writeDraft(title: string) {
  await fireEvent.press(addButton());
  await waitFor(() => expect(screen.getByLabelText('Title').props.editable).toBe(true));
  await fireEvent.changeText(screen.getByLabelText('Title'), title);
}

describe(`offline screens (${Platform.OS})`, () => {
  it('saves duration and priority from the new task form without a second creation', async () => {
    const app = setup();
    await launchOnTasks();
    await writeDraft('Submit homework');
    await fireEvent.press(screen.getByRole('button', {name:'30 min'}));
    await fireEvent.press(screen.getByRole('button', {name:'Q1 · Do first'}));
    await fireEvent.press(addButton());
    await waitFor(() => expect(app.api.fetchImpl).toHaveBeenCalledWith(expect.stringContaining('/tasks/t2/priority'), expect.objectContaining({
      method:'PATCH', body:expect.stringContaining('"quadrant":"Q1"')
    })));
    expect(app.server.posts).toEqual([expect.objectContaining({duration_minutes:30})]);
  });

  it('the saved list is readable after a restart offline, marked as saved, and holds no notes', async () => {
    const first = setup();
    await launchOnTasks();
    expect(await screen.findByText('Write report')).toBeTruthy();
    await first.identity.offline!.idle();
    expect([...first.store.items.values()].join()).not.toContain('private notes');
    await screen.unmount();

    const second = relaunch(first);
    second.server.network = 'down';
    await launchOnTasks();
    expect(await screen.findByText('Write report')).toBeTruthy();
    expect(screen.getByText(/^Saved data from .* It may be out of date\.$/)).toBeTruthy();
    expect(screen.getByText('You are offline')).toBeTruthy();

    // Back online the list reloads by itself and the marks go away.
    second.server.tasks[0]!.title = 'Write report v2';
    second.server.network = 'up';
    await check();
    expect(await screen.findByText('Write report v2')).toBeTruthy();
    expect(screen.queryByText('You are offline')).toBeNull();
    expect(screen.queryByText(/^Saved data from/)).toBeNull();
  });

  it('a draft written offline survives a restart and is not sent by the reconnection', async () => {
    const first = setup();
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Nothing planned for today')).toBeTruthy();
    first.server.network = 'down';
    await act(async () => void (await first.identity.resume()));
    await writeDraft('Buy milk');
    expect(addButton()).toBeDisabled();
    expect(screen.getByText(/It stays on this device as a draft/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await screen.unmount();
    await first.identity.offline!.idle();

    const second = relaunch(first);
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Task draft not added yet')).toBeTruthy();
    expect(second.server.posts).toEqual([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Review draft' }));
    await waitFor(() => expect(screen.getByLabelText('Title').props.value).toBe('Buy milk'));
    await fireEvent.press(addButton());
    await waitFor(() => expect(second.titles()).toEqual(['Write report', 'Buy milk']));
    await waitFor(() => expect(screen.queryByText('Task draft not added yet')).toBeNull());
    await second.identity.offline!.idle();
    expect([...second.store.items.keys()].some((key) => key.startsWith('planpal.offline.draft'))).toBe(false);
  });

  it('a retry after a lost answer adds the task once', async () => {
    const { server, titles } = setup();
    await launchOnTasks();
    await screen.findByText('Write report');
    await writeDraft('Buy milk');
    server.network = 'answer lost';
    await fireEvent.press(addButton());
    expect(await screen.findByText(/did not confirm that this task was added/)).toBeTruthy();
    expect(screen.getByLabelText('Title').props.value).toBe('Buy milk');
    server.network = 'up';
    await check();
    await fireEvent.press(addButton());
    await waitFor(() => expect(screen).toHavePathname('/tasks'));
    expect(server.posts).toHaveLength(2);
    expect(server.posts[0]!.idempotency_key).toBe(server.posts[1]!.idempotency_key);
    expect(titles()).toEqual(['Write report', 'Buy milk']);
    expect(await screen.findByText('Buy milk')).toBeTruthy();
  });

  it('a draft edited after it was already added asks before adding another task', async () => {
    const { server, titles } = setup();
    await launchOnTasks();
    await screen.findByText('Write report');
    await writeDraft('Buy milk');
    server.network = 'answer lost';
    await fireEvent.press(addButton());
    await screen.findByText(/did not confirm/);
    server.network = 'up';
    await check();
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Buy oat milk');
    await fireEvent.press(addButton());
    expect(await screen.findByText('Check your tasks first')).toBeTruthy();
    expect(titles()).toEqual(['Write report', 'Buy milk']);
    await fireEvent.press(screen.getByRole('button', { name: 'Add as another task' }));
    await waitFor(() => expect(titles()).toEqual(['Write report', 'Buy milk', 'Buy oat milk']));
  });

  it('commands and planning are off while offline and say why', async () => {
    const { server, identity } = setup();
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Nothing planned for today');
    server.network = 'down';
    await act(async () => void (await identity.resume()));
    expect(screen.getByRole('button', { name: 'Type a command' })).toBeDisabled();
    await fireEvent.press(screen.getAllByLabelText('Plan')[0]!);
    expect(await screen.findByText(/Planning needs a connection/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Plan my week' })).toBeDisabled();
  });

  it('sign-out removes the draft and the saved lists from the device', async () => {
    const { store } = setup();
    await launchOnTasks();
    await screen.findByText('Write report');
    await writeDraft('Buy milk');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getAllByLabelText('Settings')[0]!);
    await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Welcome back')).toBeTruthy();
    await waitFor(() => expect(store.items.size).toBe(0));
  });
});
