import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../../', import.meta.url));
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('A loopback DATABASE_URL is required; no database checks were run.');
const parsedUrl = new URL(databaseUrl);
if (!['postgres:', 'postgresql:'].includes(parsedUrl.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname)) {
  throw new Error('Only local PostgreSQL is allowed for acceptance checks.');
}
const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true });
const sourceCommit = git(['rev-parse', 'HEAD']).stdout.trim();
const branch = git(['branch', '--show-current']).stdout.trim();
if (!sourceCommit || !branch) throw new Error('Commit source on a local branch before verification.');
const scratch = mkdtempSync(path.join(tmpdir(), 'plan-pal-dc002-check-'));
const evidence = path.join(root, 'docs/evidence/dc002');
mkdirSync(evidence, { recursive: true });
const report = { task: 'DC-002', checkedAt: new Date().toISOString(), sourceCommit, branch, node: process.version, platform: process.platform, commands: [], allPassed: false, checkoutRemoved: false, independentReview: 'pending' };
const npmCli = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
try {
  const clone = git(['clone', '--no-local', '--single-branch', '--branch', branch, root, scratch]);
  if (clone.status !== 0) throw new Error('Clean checkout could not be created.');
  const commands = [
    ['install', ['ci', '--no-fund']],
    ['build', ['run', 'build']],
    ['typecheck', ['run', 'typecheck']],
    ['lint', ['run', 'lint']],
    ['generated', ['run', 'contracts:check']],
    ['contracts', ['run', 'test:contracts']],
    ['database', ['run', 'test:contracts:db']],
  ];
  for (const [label, args] of commands) {
    const result = spawnSync(process.execPath, [npmCli, ...args], { cwd: scratch, env: process.env, encoding: 'utf8', timeout: 180000, windowsHide: true });
    let output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    output = output.replaceAll(scratch, '<clean-checkout>').replaceAll(scratch.replaceAll('\\', '/'), '<clean-checkout>').replaceAll(databaseUrl, '<test-database>');
    if (parsedUrl.password) output = output.replaceAll(decodeURIComponent(parsedUrl.password), '<redacted>');
    writeFileSync(path.join(evidence, `${label}.log`), output);
    report.commands.push({ command: `npm ${args.join(' ')}`, exitCode: result.status, status: result.status === 0 ? 'passed' : 'failed' });
    console.log(`${result.status === 0 ? 'PASS' : 'FAIL'} npm ${args.join(' ')}`);
    if (result.status !== 0) { process.exitCode = 1; break; }
  }
  report.allPassed = report.commands.length === commands.length && report.commands.every(item => item.status === 'passed');
  if (report.allPassed) writeFileSync(path.join(evidence, 'database.json'), readFileSync(path.join(scratch, 'docs/evidence/dc002/database.json')));
  report.lockfileSha256 = createHash('sha256').update(readFileSync(path.join(root, 'package-lock.json'))).digest('hex');
} finally {
  const resolved = realpathSync(scratch);
  const allowedPrefix = `${realpathSync(tmpdir())}${path.sep}plan-pal-dc002-check-`;
  if (resolved.startsWith(allowedPrefix)) {
    rmSync(resolved, { recursive: true, force: false });
    report.checkoutRemoved = true;
  } else { process.exitCode = 1; report.cleanupError = 'Unexpected checkout path; no removal attempted.'; }
  report.finishedAt = new Date().toISOString();
  writeFileSync(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
}
