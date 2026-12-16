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

function treeHash(dir) {
  const hash = createHash('sha256');
  const list = files(dir)
    .map((file) => path.relative(dir, file).split(path.sep).join('/'))
    .sort();
  for (const rel of list) {
    hash.update(rel);
    hash.update('\0');
    hash.update(readFileSync(path.join(dir, rel)));
    hash.update('\0');
  }
  return { files: list.length, sha256: hash.digest('hex') };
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
const result = {
  platforms,
  skipped: platforms.includes('ios') ? [] : ['ios: expo prebuild generates the iOS project only on macOS or Linux'],
  fingerprint: { before: fingerprintBefore, after: fingerprintAfter, match: fingerprintBefore === fingerprintAfter },
  prebuild: { first, second, match: generatedMatch },
  leftGeneratedProjects: platforms.some((p) => existsSync(path.join(root, p))),
};
console.log(JSON.stringify(result, null, 2));
process.exit(result.fingerprint.match && generatedMatch ? 0 : 1);
