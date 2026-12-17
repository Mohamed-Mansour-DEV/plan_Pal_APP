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

/**
 * Identity configuration (DC-036). The Supabase project, the API origin and the
 * verified link domain are owner-controlled. The publishable key is public by
 * design; never put a service-role key here. Missing values leave sign-in
 * unavailable instead of pointing the app at a guessed project.
 */
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function linkDomain(): string | undefined {
  const domain = optionalEnv('PLAN_PAL_LINK_DOMAIN')?.toLowerCase();
  if (domain && !HOST.test(domain)) throw new Error('PLAN_PAL_LINK_DOMAIN must be a bare host name, such as app.example.com.');
  return domain;
}

function identityExtra(domain: string | undefined) {
  const supabaseUrl = optionalEnv('PLAN_PAL_SUPABASE_URL');
  const supabaseKey = optionalEnv('PLAN_PAL_SUPABASE_PUBLISHABLE_KEY');
  const apiUrl = optionalEnv('PLAN_PAL_API_URL');
  if (!supabaseUrl && !supabaseKey && !apiUrl && !domain) return undefined;
  return { supabaseUrl: supabaseUrl ?? null, supabaseKey: supabaseKey ?? null, apiUrl: apiUrl ?? null, linkDomain: domain ?? null };
}

/**
 * DC-041 iOS privacy manifest (written to PrivacyInfo.xcprivacy by prebuild).
 *
 * Required-reason APIs: the union of the reasons declared by the native SDKs this app links
 * (React Native, expo-constants, expo-file-system, expo-system-ui, react-native-worklets), so the
 * declarations survive static linking. Collected data: only what this build sends. It signs in
 * with email and password (Supabase Auth) and calls the Plan Pal API with the account's user ID;
 * the password is a credential, not a collected data type. No tracking, no tracking domains, no
 * analytics, advertising or crash SDK. Native voice, tasks and AI features are not in this build:
 * when they ship, add their data types here and in docs/architecture/sdk-privacy-inventory.md.
 */
export const IOS_PRIVACY_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [] as string[],
  NSPrivacyAccessedAPITypes: [
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
    { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
  ],
  NSPrivacyCollectedDataTypes: [
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeEmailAddress',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
    {
      NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeUserID',
      NSPrivacyCollectedDataTypeLinked: true,
      NSPrivacyCollectedDataTypeTracking: false,
      NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
    },
  ],
};

/**
 * DC-041 Android permission audit. The prebuild template and expo-file-system add these, but no
 * screen uses an overlay, vibration or shared storage, so they are removed from the merged manifest.
 * INTERNET stays (API and sign-in). RECORD_AUDIO is not requested: the microphone is a separate,
 * runtime permission that arrives only with native voice capture.
 */
export const ANDROID_BLOCKED_PERMISSIONS = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.VIBRATE',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

export default ({ config }: ConfigContext): ExpoConfig => {
  const easProjectId = optionalEnv('PLAN_PAL_EAS_PROJECT_ID');
  const domain = linkDomain();
  const identity = identityExtra(domain);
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
      // Universal links need the owner's apple-app-site-association on this domain.
      ...(domain ? { associatedDomains: [`applinks:${domain}`] } : {}),
      privacyManifests: IOS_PRIVACY_MANIFEST,
    },
    android: {
      package: optionalEnv('PLAN_PAL_ANDROID_PACKAGE') ?? DEV_ANDROID_PACKAGE,
      versionCode: 1,
      softwareKeyboardLayoutMode: 'resize',
      predictiveBackGestureEnabled: false,
      blockedPermissions: ANDROID_BLOCKED_PERMISSIONS,
      // Verified App Links need the owner's assetlinks.json on this domain.
      ...(domain
        ? {
            intentFilters: [
              {
                action: 'VIEW',
                autoVerify: true,
                // Same paths as LINK_PATHS in src/features/identity/config.ts.
                data: [
                  { scheme: 'https', host: domain, path: '/auth/recovery' },
                  { scheme: 'https', host: domain, path: '/sign-in' },
                ],
                category: ['BROWSABLE', 'DEFAULT'],
              },
            ],
          }
        : {}),
    },
    // Keychain/Keystore items are excluded from Android auto backup.
    plugins: ['expo-router', ['expo-secure-store', { configureAndroidBackup: true }]],
    experiments: { typedRoutes: false },
    extra: {
      ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
      ...(identity ? { identity } : {}),
    },
  };
};
