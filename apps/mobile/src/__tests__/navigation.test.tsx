import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { DeviceEventEmitter, Platform } from 'react-native';

import TabsLayout from '../../app/(tabs)/_layout';
import TodayScreen from '../../app/(tabs)/index';
import MatrixScreen from '../../app/(tabs)/matrix';
import PlanScreen from '../../app/(tabs)/plan';
import TasksScreen from '../../app/(tabs)/tasks';
import RootLayout from '../../app/_layout';
import RecoveryScreen from '../../app/auth/recovery';
import SettingsScreen from '../../app/settings';
import SignInScreen from '../../app/sign-in';
import NewTaskScreen from '../../app/task/new';
import type { NativeIdentity } from '../features/identity/identity';
import { createTestIdentity, OWNER_A, session } from '../features/identity/__tests__/fakes';

// DC-036: app screens need a session. These navigation tests start signed in
// through the real adapter, with Supabase mocked at its boundary.
let mockIdentity: NativeIdentity | null = null;
jest.mock('../features/identity/runtime', () => ({ getIdentity: () => mockIdentity }));
beforeEach(() => {
  mockIdentity = createTestIdentity({ stored: session(OWNER_A) }).identity;
});

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': TodayScreen,
  '(tabs)/tasks': TasksScreen,
  '(tabs)/matrix': MatrixScreen,
  '(tabs)/plan': PlanScreen,
  'task/new': NewTaskScreen,
  settings: SettingsScreen,
  'sign-in': SignInScreen,
  'auth/recovery': RecoveryScreen,
};

const androidOnly = Platform.OS === 'android' ? it : it.skip;

/**
 * Emits the event the Android OS sends for the hardware/gesture back action.
 * React Native's BackHandler.android listens for it and hands it to the router.
 */
async function pressHardwareBack() {
  await act(async () => {
    DeviceEventEmitter.emit('hardwareBackPress');
  });
}

async function bootToday() {
  await renderRouter(routes, { initialUrl: '/' });
  expect(await screen.findByTestId('screen-today')).toBeTruthy();
}

describe(`native navigation (${Platform.OS})`, () => {
  it('boots on Today with the four bottom tabs', async () => {
    await bootToday();
    expect(screen).toHavePathname('/');
    for (const label of ['Today', 'Tasks', 'Matrix', 'Plan']) {
      expect(screen.getAllByLabelText(label).length).toBeGreaterThan(0);
    }
  });

  it('switches tabs and shows text quadrant labels on Matrix', async () => {
    await bootToday();
    await fireEvent.press(screen.getAllByLabelText('Matrix')[0]!);
    expect(await screen.findByTestId('screen-matrix')).toBeTruthy();
    expect(screen).toHavePathname('/matrix');
    for (const label of ['Q1 · Do first', 'Q2 · Schedule', 'Q3 · Handle quickly', 'Q4 · Consider later']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('pushes task entry and returns with Cancel', async () => {
    await bootToday();
    await fireEvent.press(screen.getByRole('button', { name: 'Add task' }));
    expect(await screen.findByTestId('screen-new-task')).toBeTruthy();
    expect(screen).toHavePathname('/task/new');
    expect(screen.getByRole('button', { name: 'Add task' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen).toHavePathname('/');
  });

  it('opens settings from the header and reports the SDK', async () => {
    await bootToday();
    await fireEvent.press(screen.getAllByLabelText('Settings')[0]!);
    expect(await screen.findByTestId('screen-settings')).toBeTruthy();
    expect(screen).toHavePathname('/settings');
    expect(screen.getByText(`Platform: ${Platform.OS} ${String(Platform.Version)}`)).toBeTruthy();
  });

  androidOnly('returns from a pushed screen with the Android hardware back button', async () => {
    await bootToday();
    await fireEvent.press(screen.getAllByLabelText('Settings')[0]!);
    expect(await screen.findByTestId('screen-settings')).toBeTruthy();
    await pressHardwareBack();
    expect(screen).toHavePathname('/');
  });

  androidOnly('closes the task entry sheet with the Android hardware back button', async () => {
    await bootToday();
    await fireEvent.press(screen.getByRole('button', { name: 'Add task' }));
    expect(await screen.findByTestId('screen-new-task')).toBeTruthy();
    await pressHardwareBack();
    expect(screen).toHavePathname('/');
  });

  androidOnly('returns to the first tab with hardware back after switching tabs', async () => {
    await bootToday();
    await fireEvent.press(screen.getAllByLabelText('Plan')[0]!);
    expect(await screen.findByTestId('screen-plan')).toBeTruthy();
    expect(screen).toHavePathname('/plan');
    await pressHardwareBack();
    expect(screen).toHavePathname('/');
  });
});
