// DC-042 release script tests: node --test scripts/__tests__/ (from apps/mobile)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { crc32, deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildManifest, writeOutputs } from '../release-manifest.mjs';
import { plan } from '../release-build.mjs';
import { findSecrets, sha256, zipEntries } from '../release-lib.mjs';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OWNER = { PLAN_PAL_IOS_BUNDLE_ID: 'com.example.planpal', PLAN_PAL_ANDROID_PACKAGE: 'com.example.planpal' };

// Writes a ZIP with deflated entries (enough for IPA/AAB/APK fixtures).
function zip(file, entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content);
    const packed = deflateRawSync(data);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc32(data), 16); cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(offset, 42);
    locals.push(head, n, packed);
    central.push(cd, n);
    offset += 30 + n.length + packed.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  writeFileSync(file, Buffer.concat([...locals, cdBuf, end]));
}

// A throwaway repository with the backend files the manifest records, plus app artifacts.
function fixture({ androidExt = 'aab', androidSecret = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dc042-'));
  const put = (p, s) => { mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); writeFileSync(path.join(dir, p), s); };
  put('docs/architecture/api.yaml', 'paths:\n  /a:\n    get:\n      operationId: getA\n  /b:\n    post:\n      operationId: postB\n');
  put('packages/contracts/package.json', '{"version":"0.1.0"}');
  put('db/migrations/001_base.sql', 'create table t (id int);');
  put('apps/api/src/modules/classification/versions.ts', 'export const PROMPT_VERSION = "p-1" as const;\nexport const SCHEMA_VERSION = "s-1" as const;\n');
  put('packages/domain/classification/types.ts', 'const x = { policy_version: "pol-1" };\n');
  put('apps/api/src/modules/commands/intent-schema.ts', "export const PROMPT_VERSION = 'i-1';\n");
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  g('init', '-q'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  const head = g('rev-parse', 'HEAD');
  const art = mkdtempSync(path.join(tmpdir(), 'dc042-art-'));
  zip(path.join(art, 'app.ipa'), { 'Payload/PlanPal.app/main.jsbundle': 'const k = "sb_publishable_abc123";', 'Payload/PlanPal.app/Info.plist': '<plist/>' });
  zip(path.join(art, `app.${androidExt}`), { 'base/dex/classes.dex': androidSecret ? 'x sk-proj-' + 'a'.repeat(40) + ' y' : 'dex', 'base/assets/index.android.bundle': 'bundle' });
  const builds = (over = {}) => {
    const b = [
      { id: 'ios-1', platform: 'IOS', status: 'FINISHED', buildProfile: 'production', gitCommitHash: head, appIdentifier: 'com.example.planpal', appVersion: '0.1.0', appBuildVersion: '7', runtimeVersion: 'fp-1', distribution: 'STORE', artifacts: { buildUrl: 'https://example.invalid/ios' } },
      { id: 'and-1', platform: 'ANDROID', status: 'FINISHED', buildProfile: 'production', gitCommitHash: head, appIdentifier: 'com.example.planpal', appVersion: '0.1.0', appBuildVersion: '7', runtimeVersion: 'fp-1', distribution: 'STORE', artifacts: { buildUrl: 'https://example.invalid/and' } },
    ].map((x) => ({ ...x, ...(over[x.platform] ?? {}) }));
    const f = path.join(art, 'builds.json');
    writeFileSync(f, JSON.stringify(over.only ? b.filter((x) => x.platform === over.only) : b));
    return f;
  };
  const args = (over = {}) => ({ profile: 'production', builds: builds(over), artifact: { ios: path.join(art, 'app.ipa'), android: path.join(art, `app.${androidExt}`) }, symbols: {}, repo: dir, model: 'model-x' });
  return { dir, art, head, args, put };
}

test('a clean pair of production builds produces a manifest and checksums', () => {
  const f = fixture();
  const { manifest, text, errors } = buildManifest(f.args(), OWNER);
  assert.deepEqual(errors, []);
  assert.equal(manifest.source.commit, f.head);
  assert.equal(manifest.platforms.ios.artifact.sha256, sha256(readFileSync(path.join(f.art, 'app.ipa'))));
  assert.equal(manifest.platforms.android.easBuildId, 'and-1');
  assert.equal(manifest.platforms.ios.buildNumber, '7');
  assert.equal(manifest.backend.apiContract.operations, 2);
  assert.deepEqual(manifest.backend.models, { classificationPrompt: 'p-1', classificationSchema: 's-1', classificationPolicy: 'pol-1', intentPrompt: 'i-1' });
  assert.equal(manifest.backend.modelId, 'model-x');
  assert.equal(manifest.backend.migrations.length, 1);
  assert.match(manifest.publication, /owner actions/);
  const out = path.join(f.art, 'out');
  writeOutputs(out, manifest, text);
  const sums = readFileSync(path.join(out, 'SHA256SUMS'), 'utf8').trim().split('\n');
  assert.equal(sums.length, 2);
  assert.match(sums[0], /^[0-9a-f]{64} {2}app\.ipa$/);
});

test('a secret inside an artifact blocks the manifest', () => {
  const f = fixture({ androidSecret: true });
  const { errors } = buildManifest(f.args(), OWNER);
  assert.ok(errors.some((e) => /android artifact contains a OpenAI API key in base\/dex\/classes\.dex/.test(e)), errors.join('\n'));
});

test('builds from another commit, profile or status are refused', () => {
  const f = fixture();
  assert.ok(buildManifest(f.args({ IOS: { gitCommitHash: 'a'.repeat(40) } }), OWNER).errors.some((e) => /was built from a{40}, but HEAD is/.test(e)));
  assert.ok(buildManifest(f.args({ ANDROID: { buildProfile: 'preview' } }), OWNER).errors.some((e) => /used profile preview, not production/.test(e)));
  assert.ok(buildManifest(f.args({ IOS: { status: 'ERRORED' } }), OWNER).errors.some((e) => /status is ERRORED/.test(e)));
  assert.ok(buildManifest(f.args({ only: 'IOS' }), OWNER).errors.some((e) => /no android build/.test(e)));
});

test('development or unexpected identifiers are refused', () => {
  const f = fixture();
  assert.ok(buildManifest(f.args({ IOS: { appIdentifier: 'app.planpal.dev' } }), OWNER).errors.some((e) => /development identifier/.test(e)));
  assert.ok(buildManifest(f.args({ ANDROID: { appIdentifier: 'com.other.app' } }), OWNER).errors.some((e) => /is not the owner's com\.example\.planpal/.test(e)));
});

test('a production Android build must be an AAB', () => {
  const f = fixture({ androidExt: 'apk' });
  assert.ok(buildManifest(f.args(), OWNER).errors.some((e) => /android artifact for production must be \.aab/.test(e)));
});

test('uncommitted changes in the source tree are refused', () => {
  const f = fixture();
  f.put('packages/contracts/package.json', '{"version":"0.2.0"}');
  assert.ok(buildManifest(f.args(), OWNER).errors.some((e) => /uncommitted changes/.test(e)));
});

test('symbol files are hashed when given', () => {
  const f = fixture();
  writeFileSync(path.join(f.art, 'mapping.txt'), 'a -> b');
  const a = f.args();
  a.symbols.android = path.join(f.art, 'mapping.txt');
  const { manifest, errors } = buildManifest(a, OWNER);
  assert.deepEqual(errors, []);
  assert.equal(manifest.platforms.android.symbols.sha256, sha256(Buffer.from('a -> b')));
});

test('the secret patterns match real key shapes and ignore the public publishable key', () => {
  assert.deepEqual(findSecrets('sb_publishable_abcdefghijklmnop'), []);
  // Key-shaped values are assembled at run time so the repository's own secret scan (DC-029) stays clean.
  assert.deepEqual(findSecrets('sb_' + 'secret_' + 'abcdefghijklmnopqr'), ['Supabase secret key']);
  assert.deepEqual(findSecrets('-----BEGIN ' + 'PRIVATE KEY-----'), ['private key']);
  assert.deepEqual(findSecrets('AKIA' + 'A'.repeat(16)), ['AWS access key']);
  assert.deepEqual(findSecrets('{"type": "service_account"}'), ['Google service account']);
});

test('the ZIP reader returns deflated entries', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dc042-zip-'));
  zip(path.join(dir, 'z.zip'), { 'a.txt': 'hello', 'b/c.txt': 'x'.repeat(5000) });
  const entries = [...zipEntries(readFileSync(path.join(dir, 'z.zip')))];
  assert.deepEqual(entries.map((e) => [e.name, e.data.toString()]), [['a.txt', 'hello'], ['b/c.txt', 'x'.repeat(5000)]]);
});

test('the build driver checks the owner identifiers and never submits', () => {
  const p = plan(['--profile', 'production', '--dry-run'], {});
  assert.ok(p.problems.some((e) => /PLAN_PAL_IOS_BUNDLE_ID is not set/.test(e)));
  assert.ok(p.command.includes('--profile') && p.command.includes('production'));
  assert.ok(!p.command.includes('--auto-submit') && !p.command.includes('submit'));
  assert.ok(plan(['--profile', 'staging'], OWNER).problems.some((e) => /production or preview/.test(e)));
  for (const f of ['scripts/release-build.mjs', 'scripts/release-manifest.mjs', 'eas.json'])
    assert.doesNotMatch(readFileSync(path.join(mobile, f), 'utf8'), /auto-?submit|eas-cli', 'submit'|"submit"\s*:/i, f);
});
