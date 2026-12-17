#!/usr/bin/env node
// DC-034: builds docs/handoff/manifest.json from git and the DC-033 Jira snapshot.
// Every commit, branch tip and SHA-256 comes from git objects, so the manifest is reproducible.
// Usage (repository root, after `git fetch origin '+refs/heads/*:refs/remotes/origin/*'`):
//   node docs/evidence/dc034/build-manifest.mjs           -> writes docs/handoff/manifest.json
//   node docs/evidence/dc034/build-manifest.mjs --check   -> exits 1 if the committed file differs
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const git = (...a) => execFileSync('git', a, { maxBuffer: 64 * 1024 * 1024 });
const text = (...a) => git(...a).toString('utf8').trim();
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const baseline = Object.fromEntries(
  readFileSync('docs/evidence/dc033/baseline-refs.txt', 'utf8').trim().split('\n').map((l) => l.trim().split(' ').reverse()),
);
const tip = (branch) => text('rev-parse', baseline[`origin/${branch}`]);
const MAIN = text('rev-parse', '72649c3');
const jira = JSON.parse(readFileSync('docs/evidence/dc033/jira-snapshot.json', 'utf8'));
const jiraByDc = {};
for (const i of jira.issues) if (i.dc) jiraByDc[i.dc] = i;

// Files are hashed as stored in git (LF line endings), so the result does not depend on checkout settings.
const file = (ref, path, role) => {
  const buf = git('show', `${ref}:${path}`);
  return { path, ref: ref === MAIN ? 'main' : Object.keys(baseline).find((b) => tip(b.slice(7)) === ref)?.slice(7), commit: ref, role, bytes: buf.length, sha256: sha256(buf) };
};

const tickets = {
  'DC-030': { repo: 'main', prs: [36] },
  'DC-031': { repo: 'open', branch: 'arda-dc-031', prs: [44] },
  'DC-032': { repo: 'open', branch: 'ahmet-dc-032', prs: [] },
  'DC-033': { repo: 'open', branch: 'c-dc-033', prs: [], note: 'local branch, not yet pushed at snapshot time' },
  'DC-035': { repo: 'open', branch: 'arda-dc-035', prs: [] },
  'DC-036': { repo: 'open', branch: 'arda-dc-036', prs: [40] },
  'DC-037': { repo: 'open', branch: 'm-dc-037', prs: [] },
  'DC-038': { repo: 'open', branch: 'c-dc-038', prs: [46] },
  'DC-040': { repo: 'open', branch: 'arda-dc-040', prs: [47] },
  'DC-041': { repo: 'open', branch: 'arda-dc-041', prs: [48] },
};
for (const n of [39, ...Array.from({ length: 13 }, (_, i) => 42 + i)]) tickets[`DC-0${n}`] = { repo: 'not started', prs: [] };
for (const n of Array.from({ length: 20 }, (_, i) => 55 + i)) tickets[`DC-0${n}`] = { repo: 'not in Jira', prs: [] };

const dependencies = Object.fromEntries(
  Object.entries(tickets).sort().map(([dc, t]) => {
    const j = jiraByDc[dc];
    return [dc, {
      jira: j ? { key: j.key, status: j.status, statusCategory: j.statusCategory, owner: j.owner, reviewer: j.reviewer, estimateHours: j.estimateHours } : null,
      repository: t.repo,
      branch: t.branch ?? null,
      tip: t.branch && baseline[`origin/${t.branch}`] ? tip(t.branch) : t.repo === 'main' ? MAIN : null,
      prs: t.prs,
      ...(t.note ? { note: t.note } : {}),
    }];
  }),
);

const mobileRef = tip('m-dc-037');
const mobilePkg = JSON.parse(git('show', `${tip('arda-dc-035')}:apps/mobile/package.json`).toString());

const manifest = {
  ticket: 'DC-034 (SCRUM-39)',
  generatedFrom: { repository: 'Project-SENG/plan_Pal_APP', main: MAIN, baselineRefs: 'docs/evidence/dc033/baseline-refs.txt', jiraSnapshot: 'docs/evidence/dc033/jira-snapshot.json (2026-12-16T22:55+03:00)' },
  states: { engineeringReady: false, storeSubmitted: false, storeApproved: false, publiclyLive: false },
  releaseCandidate: { backend: null, web: null, ios: null, android: null, reason: 'No release commit or tag exists (DC-031 I-01) and no signed build exists (DC-042 not started).' },
  buildArtifacts: [],
  mobile: {
    project: 'apps/mobile',
    appVersion: mobilePkg.version,
    expo: mobilePkg.dependencies.expo,
    reactNative: mobilePkg.dependencies['react-native'],
    runtimeVersionPolicy: 'fingerprint',
    identifiers: 'development defaults; real bundle ID, package name and EAS project come from PLAN_PAL_* variables set by the owner',
    latestNativeBranches: { foundation: tip('arda-dc-035'), identity: tip('arda-dc-036'), parity: mobileRef, audio: tip('c-dc-038'), erasure: tip('arda-dc-040'), consent: tip('arda-dc-041') },
  },
  backend: {
    apiContract: file(MAIN, 'docs/architecture/api.yaml', 'DC-002 contract, 35 operations'),
    contractsPackageVersion: JSON.parse(git('show', `${MAIN}:packages/contracts/package.json`).toString()).version,
    migrations: [
      ...['001_dc001_baseline.sql', '002_dc002_contract_baseline.sql', '003_dc011_classification_lifecycle.sql'].map((m) => file(MAIN, `db/migrations/${m}`, 'migration on main')),
      file(tip('arda-dc-040'), 'db/migrations/004_dc040_account_erasure.sql', 'migration on open branch (DC-040)'),
    ],
  },
  operatorScripts: [
    ...['infra/scripts/backup.sh', 'infra/scripts/restore-verify.sh', 'infra/scripts/smoke.sh', 'infra/scripts/fingerprint.sql', 'infra/Caddyfile', 'infra/staging.env.example', 'compose.staging.yaml', 'Dockerfile', 'docs/runbooks/staging.md', 'infra/supabase/dc003-session-check.sql']
      .map((p) => file(MAIN, p, 'DC-030 staging and recovery')),
    file(tip('arda-dc-031'), 'docs/runbooks/privacy-and-provider-limits.md', 'DC-031 runbook (open branch)'),
  ],
  specifications: {
    note: 'SHA-256 as recorded in docs/architecture/source-review.md on 3 Nov 2026. The files are not in the repository; the owner confirms they are still current.',
    files: [
      { name: 'Plan-Pal-Execution-Blueprint-2.md', sha256: '2eb0820bd5bf9472ad8996ce47bf0f988debe9232de8ccffdb186a267493e08e' },
      { name: 'Plan-Pal-Product-Backlog-2.md', sha256: '9bd6dfc6498d93ea31c842a0c6fca99df2c8e81147fa4ec0fe37493db4cbdf7a' },
      { name: 'Plan-Pal-Engineering-Contents-and-Task-Index-1.md', sha256: '613abb95c7f94c3c654412cca013d091da906a3dd26ff82660094e2d7292e561' },
      { name: 'Plan-Pal-Visual-Identity-and-Interface-Specification-2.md', sha256: 'a8acf92f260d2ac9a5dbce09f9cd72069e67914e5d59cc2976067262d6fbf768' },
    ],
  },
  storeEvidence: [
    file(tip('arda-dc-041'), 'docs/architecture/sdk-privacy-inventory.md', 'SDK and data inventory, store privacy answers (DC-041)'),
    file(tip('arda-dc-040'), 'docs/architecture/account-erasure.md', 'deletion paths and retention map (DC-040)'),
    file(tip('arda-dc-035'), 'docs/evidence/dc035/device-smoke.md', 'device checklist, NOT RUN'),
    file(tip('c-dc-038'), 'docs/evidence/dc038/device-report.md', 'device checklist, NOT RUN'),
  ],
  dependencies,
};

const out = JSON.stringify(manifest, null, 1) + '\n';
if (process.argv.includes('--check')) {
  const current = readFileSync('docs/handoff/manifest.json', 'utf8').replace(/\r\n/g, '\n');
  if (current !== out) { console.log('FAIL: docs/handoff/manifest.json differs from what git produces'); process.exit(1); }
  console.log('PASS: manifest matches git');
} else {
  writeFileSync('docs/handoff/manifest.json', out);
  console.log('wrote docs/handoff/manifest.json');
}
