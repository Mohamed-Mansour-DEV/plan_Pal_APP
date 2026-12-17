#!/usr/bin/env node
// DC-042: runs a release build for both platforms on EAS, downloads the artifacts and writes the
// release manifest. It never submits to a store: publication stays an owner action.
//
// Usage (from apps/mobile, on a clean checkout of the commit to build, logged in to the owner's
// EAS account with `npx eas-cli@18 login`):
//   node scripts/release-build.mjs --profile production [--model <server model ID>] [--dry-run]
//
// --dry-run checks the preconditions and prints the commands without contacting EAS.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildManifest, writeOutputs } from './release-manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(here, '..');
const repo = path.resolve(mobile, '..', '..');
// Pinned to the major version that eas.json requires in cli.version (">= 18.0.0"), so a new
// major release of eas-cli cannot change the build without a reviewed commit.
export const EAS_CLI = 'eas-cli@18';
const EXT = { production: { ios: 'ipa', android: 'aab' }, preview: { ios: 'ipa', android: 'apk' } };

export function plan(argv, env = process.env) {
  const opts = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') opts.dryRun = true;
    else if (argv[i] === '--profile') opts.profile = argv[++i];
    else if (argv[i] === '--model') opts.model = argv[++i];
    else throw new Error(`unknown option ${argv[i]}`);
  }
  const problems = [];
  if (!EXT[opts.profile]) problems.push('--profile must be production or preview');
  const dirty = execFileSync('git', ['-C', repo, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
  if (dirty) problems.push('the working tree has uncommitted changes; EAS would build something other than the recorded commit');
  for (const name of ['PLAN_PAL_IOS_BUNDLE_ID', 'PLAN_PAL_ANDROID_PACKAGE', 'PLAN_PAL_EAS_PROJECT_ID'])
    if (!env[name]) problems.push(`${name} is not set in this shell; set it here and in the EAS "${opts.profile}" environment`);
  const out = path.join('release', `${opts.profile}`);
  const builds = path.join(out, 'builds.json');
  const command = ['--yes', EAS_CLI, 'build', '--profile', String(opts.profile), '--platform', 'all', '--non-interactive', '--wait', '--json'];
  return { opts, problems, out, builds, command };
}

async function main() {
  let p;
  try { p = plan(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  console.log(`build: npx ${p.command.join(' ')} > ${p.builds}`);
  if (p.problems.length) {
    console.error(`FAIL: not starting (${p.problems.length} problem${p.problems.length > 1 ? 's' : ''})`);
    for (const e of p.problems) console.error(`- ${e}`);
    process.exit(1);
  }
  if (p.opts.dryRun) { console.log('dry run: preconditions met, nothing sent to EAS'); return; }

  mkdirSync(p.out, { recursive: true });
  const run = spawnSync('npx', p.command, { cwd: mobile, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) { process.stderr.write(run.stderr); console.error('FAIL: eas build exited', run.status); process.exit(1); }
  writeFileSync(path.join(mobile, p.builds), run.stdout);

  const artifacts = {};
  for (const b of JSON.parse(run.stdout)) {
    const platform = String(b.platform).toLowerCase();
    const url = b.artifacts?.buildUrl;
    if (!url) { console.error(`FAIL: ${platform} build ${b.id} has no artifact URL`); process.exit(1); }
    const file = path.join(p.out, `plan-pal-${p.opts.profile}.${EXT[p.opts.profile][platform]}`);
    const res = await fetch(url);
    if (!res.ok) { console.error(`FAIL: download of ${platform} artifact returned ${res.status}`); process.exit(1); }
    writeFileSync(path.join(mobile, file), Buffer.from(await res.arrayBuffer()));
    artifacts[platform] = path.join(mobile, file);
  }
  const { manifest, text, errors, warnings } = buildManifest({ profile: p.opts.profile, builds: path.join(mobile, p.builds), artifact: artifacts, symbols: {}, model: p.opts.model, repo });
  for (const w of warnings) console.warn(`WARNING: ${w}`);
  if (errors.length) { console.error('FAIL:'); for (const e of errors) console.error(`- ${e}`); process.exit(1); }
  writeOutputs(path.join(mobile, p.out), manifest, text);
  console.log(`PASS: artifacts, manifest.json and SHA256SUMS in ${p.out}. To add symbol files, rerun release-manifest.mjs with --symbols.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
