/**
 * DC-064 monetization acceptance: the launch gate, the offer and ad-SDK scans, and the blocker register.
 * The end-to-end store flows are `todo` until DC-057/058/061/062/063 exist: they are listed, never faked.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module script, no types
import { launchGate, migrationChecksum, scanAdSdks, scanAdvertisedOffers, unaccountedOffers, validateRegister } from '../../scripts/release/monetization.mjs';

type Offer = { file: string; line: number; text: string };
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const json = (rel: string) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
const temps: string[] = [];
afterAll(() => { for (const dir of temps) rmSync(dir, { recursive: true, force: true }); });
function fixture(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dc064-'));
  temps.push(dir);
  for (const [rel, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); writeFileSync(path.join(dir, rel), text); }
  return dir;
}
const open = (id: string, extra = {}) => ({ id, title: 't', blocks: 'b', clears: 'c', state: 'open', ...extra });
const closed = (id: string, evidence?: string) => ({ id, title: 't', blocks: 'b', clears: 'c', state: 'closed', ...(evidence ? { evidence } : {}) });

describe('offer scan (no advertised unredeemable discount)', () => {
  it('finds offer words in user-facing string literals only', () => {
    const dir = fixture({
      'apps/web/src/a.tsx': "const a = 'Get 20% off today';\nconst b = \"Start your free trial\";\n// a discount in a comment is not shown\nconst c = `Redeem your offer code`;",
      'apps/web/src/b.ts': "export const ok = 'Plan your week';",
      'apps/web/src/a.test.tsx': "const t = 'discount';",
      'apps/mobile/src/c.ts': "const d = 'Invite friends to earn a discount';\nconst action = 'redeem';",
      'release/store-assets/metadata/en-US.md': '# Listing\nPlan your week.\nNew members get a free trial.',
    });
    const found = scanAdvertisedOffers(dir) as Offer[];
    // A lone identifier ('redeem' as an action name) is not copy; the store listing is scanned line by line.
    expect(found.map((o) => `${o.file}:${o.line}`)).toEqual(['apps/web/src/a.tsx:1', 'apps/web/src/a.tsx:2', 'apps/web/src/a.tsx:4',
      'apps/mobile/src/c.ts:1', 'release/store-assets/metadata/en-US.md:3']);
  });
  it('finds offer words in JSX text, which has no quotes, including multi-line children and past an {expression}', () => {
    const dir = fixture({
      'apps/mobile/src/Screen.tsx': [
        'export const Screen = () => (',
        '  <View>',
        '    <MetaText>Rewards cannot be redeemed in your store yet.</MetaText>',
        '    <BodyText>',
        '      Invite friends and get a discount',
        '      on your next plan.',
        '    </BodyText>',
        '    <BodyText>{count} friends</BodyText>',
        '    <BodyText>Plan your week</BodyText>',
        '    <Button label="Go" />',
        '  </View>',
        ');',
      ].join('\n'),
      'apps/web/src/Page.tsx': 'const n = useState<string>(x); const ok = a < b;',
    });
    const found = scanAdvertisedOffers(dir) as Offer[];
    expect(found.map((o) => `${o.file}:${o.line} ${o.text}`)).toEqual([
      'apps/mobile/src/Screen.tsx:3 Rewards cannot be redeemed in your store yet.',
      'apps/mobile/src/Screen.tsx:5 Invite friends and get a discount on your next plan.',
    ]);
  });
  it('the real tree has no JSX or string offer copy that is neither approved nor recorded', () => {
    const offers = scanAdvertisedOffers(ROOT) as Offer[];
    expect(offers.some((o) => o.file.endsWith('ReferralScreen.tsx'))).toBe(true);
    expect(unaccountedOffers(offers, json('docs/evidence/dc064/approved-offers.json'), json('docs/evidence/dc064/blockers.json'))).toEqual([]);
  });
  it('an offer counts only when approved AND redeemable, or recorded by an OPEN blocker', () => {
    const offer = { file: 'f.ts', line: 1, text: 'Get 20% off today' };
    expect(unaccountedOffers([offer], { offers: [] }, { blockers: [] })).toHaveLength(1);
    expect(unaccountedOffers([offer], { offers: [{ file: 'f.ts', text: '20% off', redeemable: false }] }, { blockers: [] })).toHaveLength(1);
    expect(unaccountedOffers([offer], { offers: [{ file: 'f.ts', text: '20% off', redeemable: true }] }, { blockers: [] })).toHaveLength(0);
    expect(unaccountedOffers([offer], { offers: [] }, { blockers: [open('B-1', { offers: [{ file: 'f.ts', text: '20% off' }] })] })).toHaveLength(0);
    expect(unaccountedOffers([offer], { offers: [] }, { blockers: [{ ...closed('B-1', 'x'), offers: [{ file: 'f.ts', text: '20% off' }] }] })).toHaveLength(1);
  });
});

describe('ad and tracking SDK scan', () => {
  it('finds ad/attribution packages anywhere in the root and mobile lockfiles', () => {
    const dir = fixture({ 'package-lock.json': JSON.stringify({ packages: { '': {}, 'node_modules/react': {}, 'node_modules/a/node_modules/react-native-appsflyer': {} } }),
      'apps/mobile/package-lock.json': JSON.stringify({ packages: { '': {}, 'node_modules/react-native-google-mobile-ads': {} } }) });
    expect(scanAdSdks(dir)).toEqual(['react-native-appsflyer', 'react-native-google-mobile-ads']);
  });
});

describe('blocker register and launch gate', () => {
  it('rejects malformed registers', () => {
    expect(validateRegister({}, undefined)).toEqual(['blockers.json must have a "blockers" array']);
    const problems = validateRegister({ blockers: [open('B-1'), open('B-1'), closed('B-2'), { ...open('X'), title: '' }, { ...open('B-3'), state: 'done' }] }, ROOT);
    expect(problems).toEqual(expect.arrayContaining(['B-1: duplicate id', 'B-2: a closed blocker needs evidence (a repository path)', 'X: id must look like B-1', 'X: title is required', 'B-3: state must be open or closed']));
    expect(validateRegister({ blockers: [closed('B-1', 'docs/missing.md')] }, ROOT)).toEqual(['B-1: evidence docs/missing.md does not exist']);
  });
  it('is ready only when nothing is open, unaccounted, unapproved or invalid', () => {
    const base = { register: { blockers: [closed('B-1', 'package.json')] }, approved: { offers: [] }, offers: [], adSdks: [], root: ROOT };
    expect(launchGate(base).ready).toBe(true);
    expect(launchGate({ ...base, register: { blockers: [open('B-1')] } }).ready).toBe(false);
    expect(launchGate({ ...base, offers: [{ file: 'f', line: 1, text: '50% off' }] }).ready).toBe(false);
    expect(launchGate({ ...base, adSdks: ['react-native-google-mobile-ads'] }).ready).toBe(false);
    expect(launchGate({ ...base, adSdks: ['react-native-google-mobile-ads'], approvedAdSdks: ['react-native-google-mobile-ads'] }).ready).toBe(true);
    expect(launchGate({ ...base, register: { blockers: [closed('B-1')] } }).ready).toBe(false);
  });
  it('computes migration checksums the way db:migrate records them (CRLF normalised)', () => {
    expect(migrationChecksum('a\r\nb\n')).toBe(migrationChecksum('a\nb\n'));
  });
});

describe('this repository (guards that stay on)', () => {
  const register = json('docs/evidence/dc064/blockers.json');
  const approved = json('docs/evidence/dc064/approved-offers.json');
  it('the blocker register is valid', () => {
    expect(validateRegister(register, ROOT)).toEqual([]);
  });
  it('every advertised offer is redeemable or recorded as an open blocker', () => {
    expect(unaccountedOffers(scanAdvertisedOffers(ROOT), approved, register)).toEqual([]);
  });
  it('no unapproved ad or tracking SDK is installed', () => {
    expect((scanAdSdks(ROOT) as string[]).filter((name) => !(approved.adSdks ?? []).includes(name))).toEqual([]);
  });
  it('every DC-064 acceptance item is either cleared with evidence or recorded as a blocker', () => {
    const text = (register.blockers as Array<{ blocks: string }>).map((b) => b.blocks).join('\n');
    for (const item of ['owner-approved policy', 'production IDs', 'support/refund workflow', 'no advertised unredeemable discount',
      'purchase', 'renew', 'refund', 'restore', 'refer', 'redeem', 'ad, privacy and no-reward']) expect(text, item).toContain(item);
  });
});

// The server-side flows are tested by the PostgreSQL suites that scripts/release/monetization-acceptance.mjs runs
// (store adapters are test doubles there). What needs a real store sandbox or an unmerged branch is listed here.
describe('store sandbox and unmerged flows (blockers B-1, B-2, B-4, B-6)', () => {
  it.todo('purchase: a real iOS sandbox and Play test-track purchase grants the entitlement after store verification');
  it.todo('renew: an accelerated sandbox renewal extends the entitlement and the AI usage period');
  it.todo('refund: a store refund notification revokes the entitlement; paid AI then returns QUOTA_EXHAUSTED');
  it.todo('restore: a new device restores the entitlement with no second charge');
  it.todo('refer: the reward is granted once per qualifying referee and never for self-referral');
  it.todo('redeem: every advertised offer redeems; expired or used codes are refused clearly');
  it.todo('ads: none for paid users; consent before personalised ads; no reward tied to watching ads');
  it.todo('privacy: no ad or analytics identifier before consent; account deletion removes entitlements');
});
