import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { BodyText, MetaText, Page, SectionTitle, Surface } from '../src/components/ui';
import { useTheme } from '../src/theme/useTheme';

/** Pushed screen that reports the running build; returns with native back. */
export default function SettingsScreen() {
  const theme = useTheme();
  const config = Constants.expoConfig;
  return (
    <Page testID="screen-settings">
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
