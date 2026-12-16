import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Native app configuration for iOS and Android (DC-035).
 *
 * Store identifiers, the EAS project and signing credentials belong to the
 * owner (Blueprint 16.1). Until the owner settles them, builds use the
 * development identifiers below. Set the PLAN_PAL_* variables to override
 * them without editing this file. Never put credentials here.
 */
const DEV_IOS_BUNDLE_ID = 'app.planpal.dev';
const DEV_ANDROID_PACKAGE = 'app.planpal.dev';

function optionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const easProjectId = optionalEnv('PLAN_PAL_EAS_PROJECT_ID');
  return {
    ...config,
    name: 'Plan Pal',
    slug: 'plan-pal',
    version: '0.1.0',
    scheme: 'planpal',
    platforms: ['ios', 'android'],
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    backgroundColor: '#F4F5F7',
    runtimeVersion: { policy: 'fingerprint' },
    ios: {
      bundleIdentifier: optionalEnv('PLAN_PAL_IOS_BUNDLE_ID') ?? DEV_IOS_BUNDLE_ID,
      buildNumber: '1',
      supportsTablet: true,
    },
    android: {
      package: optionalEnv('PLAN_PAL_ANDROID_PACKAGE') ?? DEV_ANDROID_PACKAGE,
      versionCode: 1,
      softwareKeyboardLayoutMode: 'resize',
      predictiveBackGestureEnabled: false,
    },
    plugins: [
      'expo-router',
      [
        'expo-audio',
        {
          microphonePermission: 'Plan Pal uses the microphone only while you record a voice command.',
          recordAudioAndroid: true,
          // Recording and playback stop when the app leaves the screen (DC-038).
          enableBackgroundRecording: false,
          enableBackgroundPlayback: false,
        },
      ],
    ],
    experiments: { typedRoutes: false },
    extra: easProjectId ? { eas: { projectId: easProjectId } } : {},
  };
};
