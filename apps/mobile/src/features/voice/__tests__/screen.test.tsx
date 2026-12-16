import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import VoiceScreen from '../../../../app/voice';

const mockStream = { start: jest.fn(async () => {}), stop: jest.fn() };
const mockSetAudioMode = jest.fn<Promise<void>, [object]>(async () => {});

jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  requestRecordingPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  setAudioModeAsync: (mode: object) => mockSetAudioMode(mode),
  useAudioStream: () => ({ stream: mockStream, isStreaming: false }),
}));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

it('opens the microphone on Record and closes it when the app goes to the background', async () => {
  let change: (next: AppStateStatus) => void = () => {};
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    change = listener;
    return { remove: jest.fn() };
  });
  AppState.currentState = 'active';

  await render(<SafeAreaProvider initialMetrics={metrics}><VoiceScreen /></SafeAreaProvider>);
  await act(async () => { await fireEvent.press(screen.getByRole('button', { name: 'Record' })); });
  expect(mockStream.start).toHaveBeenCalledTimes(1);
  expect(mockSetAudioMode).toHaveBeenCalledWith(expect.objectContaining({ allowsRecording: true, shouldPlayInBackground: false }));

  await act(async () => change('background'));
  expect(mockStream.stop).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Nothing was kept/)).toBeTruthy();
});
