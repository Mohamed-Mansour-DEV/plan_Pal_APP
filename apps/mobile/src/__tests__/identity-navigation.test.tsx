import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Platform } from 'react-native';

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
  settings: SettingsScreen,
  'sign-in': SignInScreen,
  'auth/recovery': RecoveryScreen,
};

describe(`native identity screens (${Platform.OS})`, () => {
  it('a cold launch without a session shows sign-in and keeps app screens closed', async () => {
    mockIdentity = createTestIdentity().identity;
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Welcome back')).toBeTruthy();
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByTestId('screen-today')).toBeNull();
  });

  it('a cold launch with a valid stored session opens Today without signing in', async () => {
    mockIdentity = createTestIdentity({ stored: session(OWNER_A) }).identity;
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByTestId('screen-today')).toBeTruthy();
    expect(screen).toHavePathname('/');
  });

  it('a stored session the API rejects returns to sign-in with an expiry message', async () => {
    const test = createTestIdentity({ stored: session(OWNER_A), valid: [] });
    mockIdentity = test.identity;
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Your session has expired. Please sign in again.')).toBeTruthy();
    expect(screen).toHavePathname('/sign-in');
    expect(test.store.items.size).toBe(0);
  });

  it('signs in with email and password and opens Today', async () => {
    mockIdentity = createTestIdentity().identity;
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByText('Welcome back');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.test');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'correct horse battery');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByTestId('screen-today')).toBeTruthy();
  });

  it('shows one generic message for a failed sign-in', async () => {
    mockIdentity = createTestIdentity().identity;
    await renderRouter(routes, { initialUrl: '/sign-in' });
    await screen.findByText('Welcome back');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.test');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'wrong password');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Unable to sign in. Check your email and password, or try again later.')).toBeTruthy();
    expect(screen.getByLabelText('Password').props.value).toBe('');
  });

  it('the recovery link routes to the new-password screen and back to sign-in', async () => {
    const test = createTestIdentity();
    test.auth.codes.set('recovery-code-123', { ownerId: OWNER_A, recovery: true });
    mockIdentity = test.identity;
    // The URL the verified universal/app link delivers on both OSs.
    await renderRouter(routes, { initialUrl: '/auth/recovery?code=recovery-code-123' });
    expect(await screen.findByText('Choose a new password')).toBeTruthy();
    expect(screen).toHavePathname('/auth/recovery');
    await fireEvent.changeText(screen.getByLabelText('New password'), 'short');
    await fireEvent.press(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByText('Use at least 12 characters for your password.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('New password'), 'a brand new password');
    await fireEvent.press(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByText('Password updated. Sign in with your new password.')).toBeTruthy();
    expect(screen).toHavePathname('/sign-in');
    expect(test.auth.updateUser).toHaveBeenCalledWith({ password: 'a brand new password' });
  });

  it('an expired or replayed recovery link is refused without signing in', async () => {
    mockIdentity = createTestIdentity().identity;
    await renderRouter(routes, { initialUrl: '/auth/recovery?code=already-used-code' });
    expect(await screen.findByText('This link is invalid or has expired. Request a new one.')).toBeTruthy();
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('a recovery session cannot open app screens', async () => {
    const test = createTestIdentity();
    test.auth.codes.set('recovery-code-123', { ownerId: OWNER_A, recovery: true });
    mockIdentity = test.identity;
    await renderRouter(routes, { initialUrl: '/auth/recovery?code=recovery-code-123' });
    await screen.findByText('Choose a new password');
    expect(screen.queryByTestId('screen-today')).toBeNull();
    expect(test.api.calls).toHaveLength(0);
  });

  it('sign out from settings clears account data and returns to sign-in', async () => {
    const test = createTestIdentity({ stored: session(OWNER_A) });
    mockIdentity = test.identity;
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('screen-today');
    await fireEvent.press(screen.getAllByLabelText('Settings')[0]!);
    expect(await screen.findByText(`Signed in as ${session(OWNER_A).user.email ?? ''}`)).toBeTruthy();
    test.identity.account.cache.set('tasks', ['private'], OWNER_A);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Welcome back')).toBeTruthy();
    expect(screen).toHavePathname('/sign-in');
    expect(test.identity.account.cache.size).toBe(0);
    await waitFor(() => expect(test.store.items.size).toBe(0));
  });

  it('DC-040 deletes the account from settings after a password check and clears this device', async () => {
    const test = createTestIdentity({ stored: session(OWNER_A) });
    mockIdentity = test.identity;
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('screen-today');
    await fireEvent.press(screen.getAllByLabelText('Settings')[0]!);
    await screen.findByTestId('screen-settings');
    test.identity.account.cache.set('tasks', ['private'], OWNER_A);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete account' }));
    await fireEvent.changeText(screen.getByLabelText('Enter your password to confirm it is you'), 'wrong password');
    await fireEvent.press(screen.getByRole('button', { name: 'Permanently delete account' }));
    expect(await screen.findByText('Your password could not be confirmed. Nothing was deleted.')).toBeTruthy();
    expect(test.api.calls.some((call) => call.url.endsWith('/account/deletion'))).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Enter your password to confirm it is you'), 'correct horse battery');
    await fireEvent.press(screen.getByRole('button', { name: 'Permanently delete account' }));
    expect(await screen.findByText('Your account and its data were deleted. You have been signed out on every device.')).toBeTruthy();
    expect(screen).toHavePathname('/sign-in');
    expect(test.identity.account.cache.size).toBe(0);
    await waitFor(() => expect(test.store.items.size).toBe(0));
  });

  it('switch account signs out first and asks for the other account', async () => {
    mockIdentity = createTestIdentity({ stored: session(OWNER_A) }).identity;
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByTestId('screen-today');
    await fireEvent.press(screen.getAllByLabelText('Settings')[0]!);
    await screen.findByTestId('screen-settings');
    await fireEvent.press(screen.getByRole('button', { name: 'Switch account' }));
    expect(await screen.findByText('Signed out. Sign in with the other account.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Email'), 'b@example.test');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'another long secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByTestId('screen-today')).toBeTruthy();
  });

  it('a build without owner identity settings says so instead of guessing a project', async () => {
    mockIdentity = null;
    await renderRouter(routes, { initialUrl: '/' });
    expect(await screen.findByText('Sign-in is not configured')).toBeTruthy();
    expect(screen.queryByTestId('screen-today')).toBeNull();
  });
});
