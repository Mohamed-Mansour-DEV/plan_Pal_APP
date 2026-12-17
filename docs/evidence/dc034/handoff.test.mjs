// DC-034 handoff package test. Run from the repository root after fetching every branch:
//   git fetch origin '+refs/heads/*:refs/remotes/origin/*'
//   node --test docs/evidence/dc034/handoff.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const git = (...a) => execFileSync('git', a, { maxBuffer: 64 * 1024 * 1024 });
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const readme = read('docs/handoff/README.md');
const matrix = read('docs/handoff/requirement-test-matrix.md');
const compat = read('docs/handoff/compatibility-matrix.md');
const dossier = read('docs/handoff/store-dossier.md');
const manifest = JSON.parse(read('docs/handoff/manifest.json'));
const jira = JSON.parse(read('docs/evidence/dc033/jira-snapshot.json'));
const STATUSES = ['PASS', 'PARTIAL', 'NOT RUN', 'BLOCKED', 'NOT STARTED', 'MISSING'];

test('manifest is reproduced exactly from git', () => {
  const out = execFileSync('node', ['docs/evidence/dc034/build-manifest.mjs', '--check'], { encoding: 'utf8' });
  assert.match(out, /PASS/);
});

test('every checksum in the manifest matches the git object it names', () => {
  const files = [manifest.backend.apiContract, ...manifest.backend.migrations, ...manifest.operatorScripts, ...manifest.storeEvidence];
  assert.equal(files.length, 20);
  for (const f of files) {
    const buf = git('show', `${f.commit}:${f.path}`);
    assert.equal(createHash('sha256').update(buf).digest('hex'), f.sha256, f.path);
    assert.equal(buf.length, f.bytes, f.path);
  }
});

test('no build, candidate or store state is claimed', () => {
  assert.deepEqual(manifest.states, { engineeringReady: false, storeSubmitted: false, storeApproved: false, publiclyLive: false });
  assert.deepEqual(manifest.buildArtifacts, []);
  for (const k of ['backend', 'web', 'ios', 'android']) assert.equal(manifest.releaseCandidate[k], null);
  for (const doc of [readme, matrix, compat, dossier]) {
    // a line may mention these states only to deny them
    for (const line of doc.split('\n').filter((l) => /\b(is|are) engineering-ready\b|\b(approved|published|submitted)\b.*\b(Apple|Google|stores?)\b|supports? (10M|ten million|10,000,000)/i.test(l)))
      assert.match(line, /\b(not|nothing|no|none|never|cannot)\b/i, `positive claim: ${line}`);
  }
  assert.match(readme, /\*\*Plan Pal is NOT engineering-ready\.\*\*/);
  assert.match(dossier, /Nothing has been submitted to Apple or Google/);
});

test('dependency states match the Jira snapshot and the branch tips', () => {
  const byDc = {};
  for (const i of jira.issues) if (i.dc) byDc[i.dc] = i;
  const baseline = read('docs/evidence/dc033/baseline-refs.txt').trim().split('\n').map((l) => l.trim().split(' '));
  for (const [dc, d] of Object.entries(manifest.dependencies)) {
    const n = +dc.slice(3);
    if (n >= 55) { assert.equal(d.jira, null, `${dc} should be absent from Jira`); assert.equal(byDc[dc], undefined); continue; }
    assert.equal(d.jira.key, byDc[dc].key, dc);
    assert.equal(d.jira.status, byDc[dc].status, dc);
    if (d.repository === 'not started') assert.equal(byDc[dc].statusCategory === 'Done', false, `${dc} not started but Done in Jira`);
    if (d.branch && d.branch !== 'c-dc-033') {
      const ref = baseline.find(([, r]) => r === `origin/${d.branch}`);
      assert.ok(ref, `${dc} branch ${d.branch} in baseline`);
      assert.ok(d.tip.startsWith(ref[0]), `${dc} tip`);
    }
  }
  assert.equal(Object.keys(manifest.dependencies).length, 10 + 14 + 20);
});

test('gate summary in README equals the counts in the requirement/test matrix', () => {
  const rows = matrix.split('\n').filter((l) => /^\| [A-D]\d+ \|/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  assert.equal(rows.length, 36);
  assert.match(readme, /\(36 rows\)/);
  const names = { A: 'A. Product gates', B: 'B. Native delivery', C: 'C. Scale, compatibility, operations', D: 'D. DC-034 acceptance' };
  for (const [sec, label] of Object.entries(names)) {
    // a cell counts once, by its first bold status word
    const first = rows.filter((r) => r[0][0] === sec).map((r) => (r[3].match(/\*\*(PASS|PARTIAL|NOT RUN|BLOCKED|NOT STARTED|MISSING|NOT SIGNED)\*\*/) || [, 'other'])[1]);
    const exact = STATUSES.map((s) => first.filter((f) => f === s).length);
    const line = readme.split('\n').find((l) => l.startsWith(`| ${label}`));
    assert.ok(line, label);
    assert.deepEqual(line.split('|').slice(2, -1).map((c) => +c.trim()), exact, label);
  }
  // every row has exactly one allowed status, except the owner row B10 and the signature row D9
  for (const r of rows) {
    if (r[0] === 'B10') { assert.match(r[3], /Owner action/); continue; }
    if (r[0] === 'D9') { assert.match(r[3], /\*\*NOT SIGNED\*\*/); continue; }
    assert.match(r[3], /\*\*(PASS|PARTIAL|NOT RUN|BLOCKED|NOT STARTED|MISSING)\*\*/, r[0]);
  }
  // only the planner gate and the release record may pass
  assert.deepEqual(rows.filter((r) => /\*\*PASS\*\*/.test(r[3])).map((r) => r[0]), ['A4', 'A7']);
});

test('compatibility matrix: native calls are checked against the contract', () => {
  const api = git('show', `${manifest.generatedFrom.main}:docs/architecture/api.yaml`).toString();
  const paths = [...api.matchAll(/^ {2}(\/[^:]+):\s*$/gm)].map((m) => m[1]);
  assert.equal([...api.matchAll(/operationId:/g)].length, 35);
  for (const p of ['/tasks', '/tasks/{id}', '/tasks/{id}/priority', '/schedule', '/plans', '/plans/{id}/apply', '/commands/interpret', '/commands/{id}', '/commands/{id}/confirm', '/consents', '/account/deletion'])
    assert.ok(paths.includes(p), `${p} in contract`);
  assert.ok(!paths.includes('/identity/session'));
  const src = git('show', `${manifest.mobile.latestNativeBranches.identity}:apps/mobile/src/features/identity/identity.ts`).toString();
  assert.match(src, /\/api\/v1\/identity\/session/);
  assert.match(compat, /`GET \/api\/v1\/identity\/session` \| \*\*No\.\*\*/);
});

test('signatures are empty while not ready, and links resolve', () => {
  const sig = readme.slice(readme.indexOf('## 9. Signatures'), readme.indexOf('## 10.'));
  for (const line of sig.split('\n').filter((l) => /^\| (Engineer|Product Owner)/.test(l))) assert.match(line, /^\| [^|]+\| +\| +\| +\|$/);
  const out = execFileSync('node', ['docs/evidence/dc033/check-links.mjs', 'docs/handoff/README.md', 'docs/handoff/requirement-test-matrix.md', 'docs/handoff/compatibility-matrix.md', 'docs/handoff/store-dossier.md'], { encoding: 'utf8' });
  assert.match(out, /PASS/);
});
