import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const evidence = path.join(root, 'docs/evidence/dc001');
mkdirSync(evidence, { recursive: true });
const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true });
const head = git(['rev-parse', 'HEAD']);
if (head.status !== 0) throw new Error('Commit the source before clean-checkout verification.');
const sourceCommit = head.stdout.trim();
const branch = git(['branch', '--show-current']).stdout.trim();
const scratch = mkdtempSync(path.join(tmpdir(), 'plan-pal-dc001-check-'));
const npmCli = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const report = {
  task: 'DC-001', part: 'A', checkedAt: new Date().toISOString(), sourceCommit, branch,
  runtime: { node: process.version, platform: process.platform },
  commands: [], cleanCheckoutRemoved: false, fullDc001Complete: false,
};
try {
  const cloned = git(['clone', '--no-local', '--single-branch', '--branch', branch, root, scratch]);
  if (cloned.status !== 0) throw new Error('Could not create clean local Git checkout.');
  const commands = [
    ['install', ['ci', '--no-fund'], 0],
    ['build', ['run', 'build'], 0],
    ['typecheck', ['run', 'typecheck'], 0],
    ['lint', ['run', 'lint'], 0],
    ['tests', ['test'], 0],
    ['db-migrate-pending', ['run', 'db:migrate'], 2],
    ['db-seed-pending', ['run', 'db:seed'], 2],
    ['integration-pending', ['run', 'test:integration'], 2],
    ['e2e-pending', ['run', 'test:e2e'], 2],
  ];
  for (const [label, args, expectedExitCode] of commands) {
    const result = spawnSync(process.execPath, [npmCli, ...args], { cwd: scratch, encoding: 'utf8', timeout: 180000, windowsHide: true });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.replaceAll(scratch, '<clean-checkout>').replaceAll(scratch.replaceAll('\\', '/'), '<clean-checkout>');
    writeFileSync(path.join(evidence, `${label}.log`), output);
    report.commands.push({ command: `npm ${args.join(' ')}`, expectedExitCode, exitCode: result.status, status: result.status === expectedExitCode ? expectedExitCode === 0 ? 'passed' : 'not_implemented_confirmed' : 'failed' });
    console.log(`${result.status === expectedExitCode ? expectedExitCode === 0 ? 'PASS' : 'PENDING' : 'FAIL'} npm ${args.join(' ')}`);
    if (result.status !== expectedExitCode) { console.log(output.slice(-4000)); process.exitCode = 1; break; }
  }
  report.lockfileSha256 = createHash('sha256').update(readFileSync(path.join(root, 'package-lock.json'))).digest('hex');
} finally {
  const resolved = realpathSync(scratch);
  const allowedPrefix = `${realpathSync(tmpdir())}${path.sep}plan-pal-dc001-check-`;
  if (!resolved.startsWith(allowedPrefix)) {
    process.exitCode = 1;
    report.cleanupError = 'Unexpected checkout path; no recursive removal attempted.';
  } else {
    console.log(`Removing own temporary checkout: ${path.basename(resolved)}`);
    rmSync(resolved, { recursive: true, force: false });
    report.cleanCheckoutRemoved = true;
  }
  report.finishedAt = new Date().toISOString();
  writeFileSync(path.join(evidence, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
}
