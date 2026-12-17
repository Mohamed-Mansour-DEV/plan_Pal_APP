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
    },
    android: {
      package: optionalEnv('PLAN_PAL_ANDROID_PACKAGE') ?? DEV_ANDROID_PACKAGE,
      versionCode: 1,
      softwareKeyboardLayoutMode: 'resize',
      predictiveBackGestureEnabled: false,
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
