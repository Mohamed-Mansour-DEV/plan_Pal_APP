#!/usr/bin/env node
// Reproducibility check for the native development build inputs (DC-035).
//
// 1. Computes the Expo fingerprint (hash of every native build input).
// 2. Generates the native projects twice with `expo prebuild --clean` and
//    compares a SHA-256 over every generated file.
// 3. Removes the generated projects and recomputes the fingerprint.
//
// iOS project generation needs macOS or Linux; on Windows only Android is
// generated and the result says so. Exit code 1 means a mismatch or failure.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const platforms = process.platform === 'win32' ? ['android'] : ['android', 'ios'];
const env = { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' };

function run(args) {
  const result = spawnSync('npx', args, { cwd: root, env, encoding: 'utf8', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    throw new Error(`npx ${args.join(' ')} exited ${result.status}`);
  }
  return result.stdout;
}

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

// Xcode project files get random 24-hex object IDs from config plugins, and
// their sections are sorted by ID, so two clean runs differ only in those IDs
// and in line order. Compare them with the IDs masked and the lines sorted:
// any real change to a setting, file or build phase still changes the hash.
const XCODE_ID = /\b[0-9A-F]{24}\b/g;
function normalized(rel, content) {
  if (!rel.endsWith('.pbxproj')) return content;
  return content.toString('utf8').replace(XCODE_ID, 'ID').split(/\r?\n/).sort().join('\n');
}

function treeHash(dir) {
  const hash = createHash('sha256');
  const perFile = {};
  const list = files(dir)
    .map((file) => path.relative(dir, file).split(path.sep).join('/'))
    .sort();
  for (const rel of list) {
    hash.update(rel);
    hash.update('\0');
    const content = normalized(rel, readFileSync(path.join(dir, rel)));
    perFile[rel] = createHash('sha256').update(content).digest('hex');
    hash.update(content);
    hash.update('\0');
  }
  return { files: list.length, sha256: hash.digest('hex'), perFile };
}

function fingerprint() {
  const output = run(['fingerprint', 'fingerprint:generate']);
  return JSON.parse(output.slice(output.indexOf('{'))).hash;
}

function removeGenerated() {
  for (const platform of ['android', 'ios']) {
    rmSync(path.join(root, platform), { recursive: true, force: true });
  }
}

function prebuild() {
  run(['expo', 'prebuild', '--clean', '--no-install', '--platform', platforms.length === 2 ? 'all' : platforms[0]]);
  return Object.fromEntries(platforms.map((p) => [p, treeHash(path.join(root, p))]));
}

removeGenerated();
const fingerprintBefore = fingerprint();
const first = prebuild();
const second = prebuild();
removeGenerated();
const fingerprintAfter = fingerprint();

const generatedMatch = platforms.every((p) => first[p].sha256 === second[p].sha256 && first[p].files > 0);
// On a mismatch, name the files that differ so the cause is visible in the log.
const differing = platforms.flatMap((p) => [...new Set([...Object.keys(first[p].perFile), ...Object.keys(second[p].perFile)])]
  .filter((rel) => first[p].perFile[rel] !== second[p].perFile[rel]).map((rel) => `${p}/${rel}`));
for (const p of platforms) { delete first[p].perFile; delete second[p].perFile; }
const result = {
  platforms,
  skipped: platforms.includes('ios') ? [] : ['ios: expo prebuild generates the iOS project only on macOS or Linux'],
  fingerprint: { before: fingerprintBefore, after: fingerprintAfter, match: fingerprintBefore === fingerprintAfter },
  prebuild: { first, second, match: generatedMatch, differing },
  leftGeneratedProjects: platforms.some((p) => existsSync(path.join(root, p))),
};
console.log(JSON.stringify(result, null, 2));
process.exit(result.fingerprint.match && generatedMatch ? 0 : 1);
