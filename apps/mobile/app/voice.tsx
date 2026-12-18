import { Linking } from 'react-native';

import { BodyText, Button, MetaText, Page, SectionTitle, Surface } from '../src/components/ui';
import type { VoiceState } from '../src/features/voice/controller';
import { useVoiceRecorder } from '../src/features/voice/useVoiceRecorder';

function message(state: VoiceState): string {
  switch (state.status) {
    case 'idle': return 'Tap Record and speak. Recording stops after 30 seconds.';
    case 'requesting': return 'Waiting for microphone permission.';
    case 'allowed': return 'Microphone allowed. Tap Record to start.';
    case 'denied': return 'Microphone access is off. You can still add tasks by typing.';
    case 'starting': return 'Starting the microphone.';
    case 'recording': return 'Recording. Tap Stop when you have finished.';
    case 'recorded': return `Recorded ${state.seconds.toFixed(1)} seconds.`;
    case 'interrupted': return state.reason === 'background'
      ? 'Recording stopped because you left the app. Nothing was kept.'
      : 'The microphone became unavailable, for example during a call. Nothing was kept.';
    case 'failed': return state.reason === 'too-short'
      ? 'That was too short. Try again and speak for a moment.'
      : 'The microphone could not be used. Try again.';
  }
}

/** DC-038 microphone test screen. Sending audio needs native sign-in (DC-036). */
export default function VoiceScreen() {
  const { state, controller } = useVoiceRecorder();
  const busy = state.status === 'starting' || state.status === 'recording';
  return (
    <Page testID="screen-voice">
      <Surface>
        <SectionTitle>Microphone test</SectionTitle>
        <BodyText>{message(state)}</BodyText>
        <MetaText>Audio stays on this phone and is not sent anywhere in this build.</MetaText>
      </Surface>
      {state.status === 'recording' ? (
        <Button label="Stop" onPress={() => controller.stop()} />
      ) : (
        <Button label="Record" disabled={busy || state.status === 'requesting'} onPress={() => void controller.start()} />
      )}
      {busy ? <Button label="Cancel" kind="secondary" onPress={() => controller.cancel()} /> : null}
      {state.status === 'recorded' ? <Button label="Delete recording" kind="secondary" onPress={() => controller.discard()} /> : null}
      {state.status === 'denied' && !state.canAskAgain ? (
        <Button label="Open phone settings" kind="secondary" onPress={() => void Linking.openSettings()} />
      ) : null}
    </Page>
  );
}
