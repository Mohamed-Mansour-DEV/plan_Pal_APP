import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(root, 'docs/evidence/dc003');
mkdirSync(output, { recursive: true });
const checks = [
  ['identity', ['node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.identity.config.ts']],
  ['database', ['--env-file-if-exists=.env', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.identity-db.config.ts']],
  ['api-boundary', ['node_modules/vitest/vitest.mjs', 'run', 'tests/foundation/api.test.ts']],
  ['build-api', ['node_modules/typescript/bin/tsc', '--project', 'apps/api/tsconfig.json']],
  ['build-web-types', ['node_modules/typescript/bin/tsc', '--project', 'apps/web/tsconfig.json']],
  ['build-web', ['node_modules/vite/bin/vite.js', 'build', '--config', 'apps/web/vite.config.ts']],
  ['types', ['node_modules/typescript/bin/tsc', '--project', 'tsconfig.tests.json']],
  ['lint', ['node_modules/eslint/bin/eslint.js', '.']],
  ['unchanged-contracts', ['scripts/contracts/build.mjs', '--check']],
];
const report = {
  task: 'DC-003', date: new Date().toISOString(), checks: [],
  liveProviderChecksIncluded: false, fullDomainCrudVerified: false, independentReviewPassed: false,
  published: false, status: 'local implementation; external acceptance pending',
};
for (const [name, args] of checks) {
  const result = spawnSync(process.execPath, args, { cwd: root, env: process.env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  writeFileSync(path.join(output, `${name}.log`), `${result.stdout ?? ''}${result.stderr ?? ''}`);
  report.checks.push({ name, command: `node ${args.join(' ')}`, exitCode: result.status, passed: result.status === 0 });
  console.log(`${result.status === 0 ? 'PASS' : 'FAIL'} ${name}`);
}
report.localChecksPassed = report.checks.every(check => check.passed);
writeFileSync(path.join(output, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`);
if (!report.localChecksPassed) process.exitCode = 1;
