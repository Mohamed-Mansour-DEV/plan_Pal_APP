#!/usr/bin/env node
// DC-042: writes the release manifest and SHA256SUMS for a pair of EAS release builds, and refuses
// to do so if the builds cannot be traced to the checked-out source or an artifact holds a secret.
//
// Usage (from apps/mobile, after the builds finished and the artifacts were downloaded):
//   node scripts/release-manifest.mjs --profile production --builds release/builds.json \
//     --artifact ios=release/plan-pal.ipa --artifact android=release/plan-pal.aab \
//     [--symbols ios=release/dsym.zip] [--symbols android=release/mapping.txt] \
//     [--model <server model ID>] [--out release/production-<commit>]
//
// builds.json is the output of `eas build ... --json` (an array of build objects).
// Exit code 0: manifest written. Exit code 1: one or more checks failed; nothing is written.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findSecrets, scanArchive, sha256 } from './release-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PLATFORMS = ['ios', 'android'];
const DEV_ID = 'app.planpal.dev';
const ARTIFACT_TYPES = {
  production: { ios: '.ipa', android: '.aab' },
  preview: { ios: '.ipa', android: '.apk' },
};

export function parseArgs(argv) {
  const args = { artifact: {}, symbols: {}, repo: path.resolve(here, '..', '..', '..') };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const value = argv[++i];
    if (value === undefined) throw new Error(`--${key} needs a value`);
    if (key === 'artifact' || key === 'symbols') {
      const [platform, file] = value.split(/=(.*)/s);
      if (!PLATFORMS.includes(platform) || !file) throw new Error(`--${key} must be ios=<path> or android=<path>`);
      args[key][platform] = file;
    } else if (['profile', 'builds', 'model', 'out', 'repo'].includes(key)) args[key] = value;
    else throw new Error(`unknown option --${key}`);
  }
  return args;
}

const git = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();

function backend(repo) {
  const read = (p) => readFileSync(path.join(repo, p));
  const api = read('docs/architecture/api.yaml');
  const text = (p) => read(p).toString('utf8');
  const version = (p, name) => text(p).match(new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`))?.[1] ?? null;
  const migrations = execFileSync('git', ['-C', repo, 'ls-files', 'db/migrations/*.sql'], { encoding: 'utf8' })
    .trim().split('\n').filter(Boolean)
    .map((p) => ({ path: p, sha256: sha256(read(p)) }));
  return {
    apiContract: { path: 'docs/architecture/api.yaml', sha256: sha256(api), operations: (api.toString('utf8').match(/operationId:/g) ?? []).length },
    contractsPackage: JSON.parse(text('packages/contracts/package.json')).version,
    migrations,
    models: {
      classificationPrompt: version('apps/api/src/modules/classification/versions.ts', 'PROMPT_VERSION'),
      classificationSchema: version('apps/api/src/modules/classification/versions.ts', 'SCHEMA_VERSION'),
      classificationPolicy: text('packages/domain/classification/types.ts').match(/policy_version:\s*["']([^"']+)["']/)?.[1] ?? null,
      intentPrompt: version('apps/api/src/modules/commands/intent-schema.ts', 'PROMPT_VERSION'),
    },
  };
}

export function buildManifest(args, env = process.env) {
  const errors = [];
  const profile = args.profile;
  if (!ARTIFACT_TYPES[profile]) throw new Error('--profile must be production or preview');
  if (!args.builds) throw new Error('--builds is required');

  const head = git(args.repo, 'rev-parse', 'HEAD');
  const dirty = git(args.repo, 'status', '--porcelain', '--untracked-files=no').split('\n').filter(Boolean);
  if (dirty.length) errors.push(`working tree has uncommitted changes (${dirty.length} files); build and record from a clean checkout`);

  let builds = JSON.parse(readFileSync(args.builds, 'utf8'));
  if (!Array.isArray(builds)) builds = [builds];
  const byPlatform = {};
  for (const b of builds) byPlatform[String(b.platform).toLowerCase()] = b;

  const idVars = { ios: 'PLAN_PAL_IOS_BUNDLE_ID', android: 'PLAN_PAL_ANDROID_PACKAGE' };
  const expectedIds = { ios: env[idVars.ios], android: env[idVars.android] };
  const warnings = [];
  const platforms = {};
  for (const p of PLATFORMS) {
    const b = byPlatform[p];
    if (!b) { errors.push(`no ${p} build in ${args.builds}`); continue; }
    if (b.status !== 'FINISHED') errors.push(`${p} build ${b.id} status is ${b.status}, not FINISHED`);
    if (b.buildProfile !== profile) errors.push(`${p} build ${b.id} used profile ${b.buildProfile}, not ${profile}`);
    if (b.gitCommitHash !== head) errors.push(`${p} build ${b.id} was built from ${b.gitCommitHash}, but HEAD is ${head}`);
    if (b.appIdentifier === DEV_ID) errors.push(`${p} build ${b.id} uses the development identifier ${DEV_ID}`);
    if (!expectedIds[p]) errors.push(`${idVars[p]} is not set, so the ${p} build identifier cannot be checked against the owner's`);
    else if (b.appIdentifier !== expectedIds[p])
      errors.push(`${p} build ${b.id} identifier ${b.appIdentifier ?? '(none recorded)'} is not the owner's ${expectedIds[p]}`);

    const file = args.artifact[p];
    let artifact = null;
    if (!file) errors.push(`no --artifact ${p}=<path>`);
    else if (!existsSync(file)) errors.push(`${p} artifact ${file} does not exist`);
    else {
      if (!file.toLowerCase().endsWith(ARTIFACT_TYPES[profile][p])) errors.push(`${p} artifact for ${profile} must be ${ARTIFACT_TYPES[profile][p]}`);
      const buf = readFileSync(file);
      let scan = { hits: [], skipped: [] };
      try { scan = scanArchive(file); } catch (e) { errors.push(`${p} artifact is not a readable archive: ${e.message}`); }
      for (const hit of scan.hits) errors.push(`${p} artifact contains a ${hit.secrets.join(', ')} in ${hit.entry}`);
      for (const s of scan.skipped) {
        if (s.code) errors.push(`${p} artifact code entry ${s.entry} was not scanned (${s.reason})`);
        else warnings.push(`${p} artifact entry ${s.entry} was not scanned (${s.reason})`);
      }
      artifact = { file: path.basename(file), bytes: buf.length, sha256: sha256(buf), secretScan: { hits: scan.hits.length, skipped: scan.skipped.map(({ entry, reason }) => ({ entry, reason })) } };
    }
    const sym = args.symbols[p];
    let symbols = null;
    if (sym) {
      if (!existsSync(sym)) errors.push(`${p} symbols ${sym} do not exist`);
      else { const buf = readFileSync(sym); symbols = { file: path.basename(sym), bytes: buf.length, sha256: sha256(buf) }; }
    }
    platforms[p] = {
      easBuildId: b.id ?? null,
      buildUrl: b.artifacts?.buildUrl ?? null,
      identifier: b.appIdentifier ?? null,
      appVersion: b.appVersion ?? null,
      buildNumber: b.appBuildVersion ?? null,
      runtimeVersion: b.runtimeVersion ?? null,
      sdkVersion: b.sdkVersion ?? null,
      distribution: b.distribution ?? null,
      artifact,
      symbols,
    };
  }

  const manifest = {
    ticket: 'DC-042',
    profile,
    source: { repository: 'Project-SENG/plan_Pal_APP', commit: head, mobileVersion: JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version },
    platforms,
    backend: { ...backend(args.repo), modelId: args.model ?? null },
    publication: 'none: these are release candidates. Submission and release are owner actions.',
  };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  for (const s of findSecrets(text)) errors.push(`manifest would contain a ${s}`);
  return { manifest, text, errors, warnings };
}

export function writeOutputs(out, manifest, text) {
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'manifest.json'), text);
  const sums = PLATFORMS.flatMap((p) => [manifest.platforms[p]?.artifact, manifest.platforms[p]?.symbols].filter(Boolean))
    .map((f) => `${f.sha256}  ${f.file}`).join('\n') + '\n';
  writeFileSync(path.join(out, 'SHA256SUMS'), sums);
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const { manifest, text, errors, warnings } = buildManifest(args);
  for (const w of warnings) console.warn(`WARNING: ${w}`);
  if (errors.length) {
    console.error(`FAIL: release manifest not written (${errors.length} problem${errors.length > 1 ? 's' : ''})`);
    for (const e of errors) console.error(`- ${e}`);
    process.exit(1);
  }
  const out = args.out ?? path.join('release', `${manifest.profile}-${manifest.source.commit.slice(0, 12)}`);
  writeOutputs(out, manifest, text);
  console.log(`PASS: wrote ${path.join(out, 'manifest.json')} and SHA256SUMS for commit ${manifest.source.commit}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
