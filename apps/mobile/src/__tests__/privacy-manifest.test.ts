/**
 * DC-041: the iOS privacy manifest and Android permissions match the SDKs this app links and
 * the data it sends. When a dependency or native module changes, this test fails until
 * app.config.ts and docs/architecture/sdk-privacy-inventory.md are updated together.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import appConfig, { ANDROID_BLOCKED_PERMISSIONS, GOOGLE_SAMPLE_ADMOB_APP_IDS, IOS_PRIVACY_MANIFEST } from '../../app.config';

const root = join(__dirname, '..', '..');
const config = appConfig({ config: {} } as never);

/** Direct dependencies reviewed in docs/architecture/sdk-privacy-inventory.md. */
const REVIEWED_DEPENDENCIES = [
  '@expo/metro-runtime', '@expo/vector-icons', '@supabase/supabase-js', 'expo', 'expo-audio', 'expo-constants', 'expo-dev-client',
  'expo-font', 'expo-linking', 'expo-router', 'expo-secure-store', 'expo-status-bar', 'expo-system-ui', 'react',
  'react-dom', 'react-native', 'react-native-google-mobile-ads', 'react-native-safe-area-context', 'react-native-screens', 'react-native-url-polyfill',
];

/**
 * Native iOS modules that autolinking resolves for this app (expo-modules-autolinking
 * `resolve` and `react-native-config`, recorded in the inventory). Their own privacy manifests
 * declare the required-reason APIs below.
 */
const LINKED_IOS_PACKAGES = [
  '@expo/dom-webview', '@expo/log-box', 'expo', 'expo-asset', 'expo-constants', 'expo-dev-client', 'expo-dev-launcher',
  'expo-dev-menu', 'expo-dev-menu-interface', 'expo-file-system', 'expo-font', 'expo-glass-effect', 'expo-json-utils',
  'expo-keep-awake', 'expo-linking', 'expo-manifests', 'expo-modules-core', 'expo-modules-jsi', 'expo-router',
  'expo-secure-store', 'expo-status-bar', 'expo-system-ui', 'expo-updates-interface', 'react-native',
  'react-native-gesture-handler', 'react-native-google-mobile-ads', 'react-native-reanimated', 'react-native-safe-area-context', 'react-native-screens',
  'react-native-worklets',
];

function privacyFiles(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'android' || name.startsWith('.')) continue;
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) privacyFiles(path, found);
    else if (name === 'PrivacyInfo.xcprivacy') found.push(path);
  }
  return found;
}

/** { category: Set(reasons) } read from a plist's NSPrivacyAccessedAPITypes. */
function declaredReasons(xml: string) {
  const result = new Map<string, Set<string>>();
  const entries = xml.split('<key>NSPrivacyAccessedAPIType</key>').slice(1);
  for (const entry of entries) {
    const category = /<string>(NSPrivacyAccessedAPICategory\w+)<\/string>/.exec(entry)?.[1];
    const reasons = /<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(entry)?.[1] ?? '';
    if (!category) continue;
    const set = result.get(category) ?? new Set<string>();
    for (const match of reasons.matchAll(/<string>([^<]+)<\/string>/g)) set.add(match[1]!.trim());
    result.set(category, set);
  }
  return result;
}

describe('DC-041 SDK privacy manifest', () => {
  it('reviews every direct dependency; the only advertising SDK is the pinned Google Mobile Ads banner SDK (DC-062), with no analytics, tracking or crash SDK', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual([...REVIEWED_DEPENDENCIES].sort());
    expect(Object.keys(pkg.dependencies).filter((name) => /analytics|firebase|sentry|crashlytics|amplitude|segment|mixpanel|admob|ads|tracking|bugsnag/i.test(name))).toEqual(['react-native-google-mobile-ads']);
    expect(pkg.dependencies['react-native-google-mobile-ads']).toBe('17.6.1');
  });

  it('declares every required-reason API that the linked iOS SDKs declare', () => {
    const declared = new Map(IOS_PRIVACY_MANIFEST.NSPrivacyAccessedAPITypes.map((entry) => [entry.NSPrivacyAccessedAPIType, new Set(entry.NSPrivacyAccessedAPITypeReasons)]));
    let files = 0;
    for (const name of LINKED_IOS_PACKAGES) {
      const dir = join(root, 'node_modules', name);
      expect(existsSync(dir)).toBe(true);
      for (const file of privacyFiles(dir)) {
        files++;
        for (const [category, reasons] of declaredReasons(readFileSync(file, 'utf8'))) {
          for (const reason of reasons) expect(`${category} ${reason}: ${declared.get(category)?.has(reason) ? 'declared' : 'missing'}`).toBe(`${category} ${reason}: declared`);
        }
      }
    }
    expect(files).toBeGreaterThan(0);
  });

  // The app's own manifest declares the app's own data. The Google Mobile Ads and UMP SDKs ship their own privacy manifests in their
  // CocoaPods (not in node_modules), which Xcode merges into the privacy report; docs/architecture/sdk-privacy-inventory.md lists them.
  it('declares no tracking and only the data the app itself sends', () => {
    expect(config.ios?.privacyManifests).toEqual(IOS_PRIVACY_MANIFEST);
    expect(IOS_PRIVACY_MANIFEST.NSPrivacyTracking).toBe(false);
    expect(IOS_PRIVACY_MANIFEST.NSPrivacyTrackingDomains).toEqual([]);
    expect(IOS_PRIVACY_MANIFEST.NSPrivacyCollectedDataTypes.map((entry) => entry.NSPrivacyCollectedDataType)).toEqual([
      'NSPrivacyCollectedDataTypeEmailAddress', 'NSPrivacyCollectedDataTypeUserID',
    ]);
    for (const entry of IOS_PRIVACY_MANIFEST.NSPrivacyCollectedDataTypes) {
      expect(entry.NSPrivacyCollectedDataTypeTracking).toBe(false);
      expect(entry.NSPrivacyCollectedDataTypePurposes).toEqual(['NSPrivacyCollectedDataTypePurposeAppFunctionality']);
    }
  });

  it('requests only the microphone (DC-038) and no other unnecessary permission', () => {
    const plist = (config.ios?.infoPlist ?? {}) as Record<string, unknown>;
    expect(Object.keys(plist).filter((key) => /UsageDescription$/.test(key))).toEqual([]);
    expect(config.android?.permissions ?? []).toEqual([]);
    expect(config.android?.blockedPermissions).toEqual(ANDROID_BLOCKED_PERMISSIONS);
    expect(ANDROID_BLOCKED_PERMISSIONS).not.toContain('android.permission.INTERNET');
    // The microphone comes only from the expo-audio plugin (recording is on screen only, never in the background);
    // the secure-store backup plugin and the router add no permission.
    // DC-062: the Google Mobile Ads plugin sets the AdMob app ids (Google's sample ids by default) and delays app measurement until
    // the SDK is started; it gets no userTrackingUsageDescription, so no App Tracking Transparency prompt and no IDFA.
    expect(config.plugins).toEqual([
      'expo-router',
      ['expo-secure-store', { configureAndroidBackup: true }],
      ['expo-audio', expect.objectContaining({ recordAudioAndroid: true, enableBackgroundRecording: false, enableBackgroundPlayback: false })],
      ['react-native-google-mobile-ads', { androidAppId: GOOGLE_SAMPLE_ADMOB_APP_IDS.android, iosAppId: GOOGLE_SAMPLE_ADMOB_APP_IDS.ios, delayAppMeasurementInit: true }],
    ]);
  });
});
