import { Slot } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import CommandStub from '../../app/command';
import TodayScreen from '../../app/(tabs)/index';

const mockApi = { listSchedule: jest.fn(), listTasks: jest.fn() };
jest.mock('../features/api/useApi', () => ({ useApi: () => mockApi }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
function Shell() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <Slot />
    </SafeAreaProvider>
  );
}

beforeEach(() => {
  Object.values(mockApi).forEach((fn) => fn.mockReset());
  mockApi.listTasks.mockResolvedValue({ items: [{ id: 't1', title: 'Write report' }], nextCursor: null });
});

describe('today screen', () => {
  it('lists today\'s blocks with task titles', async () => {
    mockApi.listSchedule.mockResolvedValue({
      items: [{ id: 'b', task_id: 't1', start_at: '2026-12-17T09:00:00.000Z', end_at: '2026-12-17T09:30:00.000Z', source: 'auto', locked: false, version: 1, owner_id: 'o' }],
      schedule_version: 1,
    });
    await renderRouter({ _layout: Shell, index: TodayScreen });
    expect(await screen.findByText(/Write report/)).toBeTruthy();
  });

  it('names the next action when nothing is planned', async () => {
    mockApi.listSchedule.mockResolvedValue({ items: [], schedule_version: 1 });
    await renderRouter({ _layout: Shell, index: TodayScreen });
    expect(await screen.findByText('Nothing planned for today')).toBeTruthy();
    expect(screen.getByText('Add a task to start your day.')).toBeTruthy();
  });

  it('opens the command panel', async () => {
    mockApi.listSchedule.mockResolvedValue({ items: [], schedule_version: 1 });
    await renderRouter({ _layout: Shell, index: TodayScreen, command: CommandStub });
    await screen.findByText('Nothing planned for today');
    await fireEvent.press(screen.getByRole('button', { name: 'Type a command' }));
    expect(await screen.findByText('What do you want to do?')).toBeTruthy();
  });

  it('shows a plain error with a retry when loading fails', async () => {
    mockApi.listSchedule.mockRejectedValue(new TypeError('Network request failed'));
    await renderRouter({ _layout: Shell, index: TodayScreen });
    expect(await screen.findByText('No connection. Check your network and try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
