/** DC-038: connects VoiceController to expo-audio and the app lifecycle. */
import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioStream,
} from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { TARGET_RATE } from '../../../../web/src/features/voice/audio';
import { VoiceController, type VoiceState } from './controller';

export function useVoiceRecorder() {
  const [state, setState] = useState<VoiceState>({ status: 'idle' });
  const controllerRef = useRef<VoiceController | null>(null);
  // The requested rate is a request only; each buffer reports the real one.
  const { stream } = useAudioStream({
    sampleRate: TARGET_RATE,
    channels: 1,
    encoding: 'float32',
    onBuffer: (buffer) =>
      controllerRef.current?.add({
        samples: new Float32Array(buffer.data.slice(0)),
        sampleRate: buffer.sampleRate,
        channels: buffer.channels,
      }),
  });
  const streamRef = useRef(stream);
  streamRef.current = stream;

  if (!controllerRef.current) {
    controllerRef.current = new VoiceController(
      {
        getPermission: getRecordingPermissionsAsync,
        requestPermission: requestRecordingPermissionsAsync,
        open: async () => {
          await setAudioModeAsync({
            allowsRecording: true,
            playsInSilentMode: true,
            shouldPlayInBackground: false,
            interruptionMode: 'doNotMix',
          });
          await streamRef.current.start();
        },
        close: () => {
          try {
            streamRef.current.stop();
          } catch {
            // Already released when the screen closed.
          }
          setAudioModeAsync({ allowsRecording: false }).catch(() => {});
        },
      },
      setState,
      () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
    );
  }
  const controller = controllerRef.current;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => controller.appStateChanged(next));
    return () => {
      subscription.remove();
      controller.cancel();
    };
  }, [controller]);

  return { state, controller };
}
