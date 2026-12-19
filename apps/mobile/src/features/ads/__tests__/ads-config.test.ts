import { readFileSync } from 'node:fs';
import path from 'node:path';

import { loadAdsSdk, setAdsSdk } from '../sdk';

describe('native ads build configuration', () => {
  const originalEnv = { ...process.env };
  afterEach(() => { process.env = { ...originalEnv }; jest.resetModules(); });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const load = () => (require('../../../../app.config') as { default: (c: { config: object }) => { extra?: { ads?: Record<string, string> } } }).default({ config: {} });

  it('where the native module cannot load (this jest run, a web bundle), the loader returns null and slots collapse', () => {
    setAdsSdk(undefined);
    expect(loadAdsSdk()).toBeNull();
  });
  it('adds nothing to the app config by default', () => {
    delete process.env.PLAN_PAL_ADS_MODE;
    expect(load().extra?.ads).toBeUndefined();
  });
  it('test mode is allowed for development and refused for the production build profile', () => {
    process.env.PLAN_PAL_ADS_MODE = 'test';
    expect(load().extra?.ads).toMatchObject({ mode: 'test', audience: 'unknown' });
    process.env.EAS_BUILD_PROFILE = 'production';
    expect(() => load()).toThrow(/not allowed for the production build profile/);
  });
  it('production mode needs real unit ids and refuses Google test ids', () => {
    process.env.PLAN_PAL_ADS_MODE = 'production';
    expect(() => load()).toThrow(/real/);
    process.env.PLAN_PAL_ADS_ANDROID_BANNER_UNIT = 'ca-app-pub-3940256099942544/6300978111';
    process.env.PLAN_PAL_ADS_IOS_BANNER_UNIT = 'ca-app-pub-3940256099942544/2934735716';
    expect(() => load()).toThrow(/real/);
    process.env.PLAN_PAL_ADS_ANDROID_BANNER_UNIT = 'ca-app-pub-1234567890123456/1234567890';
    process.env.PLAN_PAL_ADS_IOS_BANNER_UNIT = 'ca-app-pub-1234567890123456/0987654321';
    expect(() => load()).toThrow(/sample app ids are refused/); // real units, but still Google's sample app ids
    process.env.PLAN_PAL_ADS_ANDROID_APP_ID = 'ca-app-pub-1234567890123456~1234567890';
    process.env.PLAN_PAL_ADS_IOS_APP_ID = 'ca-app-pub-1234567890123456~0987654321';
    expect(load().extra?.ads).toMatchObject({ mode: 'production' });
  });
  it('the SDK plugin gets Google sample app ids by default, the owner\'s ids when set, and refuses malformed ones', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const plugin = () => ((require('../../../../app.config') as { default: (c: { config: object }) => { plugins?: unknown[] } }).default({ config: {} }).plugins ?? [])
      .find((entry) => Array.isArray(entry) && entry[0] === 'react-native-google-mobile-ads') as [string, Record<string, unknown>];
    expect(plugin()[1]).toEqual({ androidAppId: 'ca-app-pub-3940256099942544~3347511713', iosAppId: 'ca-app-pub-3940256099942544~1458002511', delayAppMeasurementInit: true });
    jest.resetModules();
    process.env.PLAN_PAL_ADS_ANDROID_APP_ID = 'ca-app-pub-1234567890123456~1234567890';
    process.env.PLAN_PAL_ADS_IOS_APP_ID = 'ca-app-pub-1234567890123456~0987654321';
    expect(plugin()[1]).toMatchObject({ androidAppId: 'ca-app-pub-1234567890123456~1234567890', iosAppId: 'ca-app-pub-1234567890123456~0987654321' });
    jest.resetModules();
    process.env.PLAN_PAL_ADS_IOS_APP_ID = 'not-an-id';
    expect(() => plugin()).toThrow(/must be AdMob app ids/);
  });
  it('rejects an unknown mode', () => {
    process.env.PLAN_PAL_ADS_MODE = 'live';
    expect(() => load()).toThrow(/off, test or production/);
  });
  it('the config file carries no real ad unit or app id: only Google\'s published sample ids (publisher 3940256099942544)', () => {
    const text = readFileSync(path.join(__dirname, '../../../../app.config.ts'), 'utf8');
    const ids = text.match(/ca-app-pub-\d{16}[~/]\d{10}/g) ?? [];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(id).toMatch(/^ca-app-pub-3940256099942544[~/]/);
  });
});
