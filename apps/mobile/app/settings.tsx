import Constants from 'expo-constants';
import { useCallback } from 'react';
import { Platform } from 'react-native';

import { BodyText, Button, MetaText, Page, SectionTitle, Surface } from '../src/components/ui';
import { AiConsentSection } from '../src/features/consent/AiConsentSection';
import { useIdentity } from '../src/features/identity/IdentityProvider';
import { useTheme } from '../src/theme/useTheme';

/** Pushed screen that reports the running build; returns with native back. */
export default function SettingsScreen() {
  const theme = useTheme();
  const config = Constants.expoConfig;
  const { identity, snapshot } = useIdentity();
  const request = useCallback(
    (path: string, init?: RequestInit) => (identity ? identity.account.request(path, init) : Promise.reject(new Error('Sign in to continue.'))),
    [identity],
  );
  return (
    <Page testID="screen-settings">
      <Surface>
        <SectionTitle>Account</SectionTitle>
        <BodyText>{`Signed in as ${snapshot.session?.user.email ?? 'unknown'}`}</BodyText>
        {/* Switching and signing out both clear this account's data from the device first. */}
        <MetaText>Signing out or switching deletes the task draft and saved lists from this device.</MetaText>
        <Button
          label="Switch account"
          kind="secondary"
          onPress={() => void identity?.signOut('Signed out. Sign in with the other account.')}
        />
        <Button label="Sign out" onPress={() => void identity?.signOut()} />
      </Surface>
      {/* DC-041: AI-sharing choice, stored on the server and revocable at any time. */}
      {identity ? <AiConsentSection request={request} /> : null}
      <Surface>
        <SectionTitle>About this build</SectionTitle>
        <BodyText>{`Plan Pal ${config?.version ?? 'unknown'}`}</BodyText>
        <MetaText>{`Platform: ${Platform.OS} ${String(Platform.Version)}`}</MetaText>
        <MetaText>{`Expo SDK: ${config?.sdkVersion ?? 'unknown'}`}</MetaText>
      </Surface>
      <Surface>
        <SectionTitle>Appearance</SectionTitle>
        <BodyText>{`Follows the system setting. Current: ${theme.scheme}.`}</BodyText>
      </Surface>
    </Page>
  );
}
