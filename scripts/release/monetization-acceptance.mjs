/**
 * DC-064 monetization acceptance run: every server-side monetization suite on PostgreSQL, the
 * monetization unit tests, then the launch gate. Writes the whole log to dc064-acceptance.txt in
 * your home folder (repository folder, home folder and user name hidden).
 *
 *   node --env-file-if-exists=.env scripts/release/monetization-acceptance.mjs
 *
 * The suites cover, with the store adapters as test doubles (see blockers B-1, B-2):
 * purchase, renew, grace, cancel, refund, restore and cross-account binding (DC-056, entitlements);
 * plan metering, wallets and refund of units (DC-048/DC-058, usage); referral qualification, vesting,
 * refunds and fraud holds (DC-059, referral); redemption reservations and reconciliation, referral
 * routes (DC-060/DC-061, redemption); revenue import without double counting (DC-063, revenue).
 * Store sandbox runs are NOT part of this: they need owner accounts (blockers).
 * Exit 0 only when every suite passed AND the gate is ready; 1 otherwise (the gate is expected to be BLOCKED today).
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOG = path.join(homedir(), 'dc064-acceptance.txt');
const SUITES = [
  ['DC-056 entitlements: purchase, renew, refund, restore, binding', 'vitest.entitlements-db.config.ts'],
  ['DC-048/DC-058 plan metering and wallets', 'vitest.usage-db.config.ts'],
  ['DC-059 referral ledger', 'vitest.referral-db.config.ts'],
  ['DC-060/DC-061 redemption and referral routes', 'vitest.redemption-db.config.ts'],
  ['DC-063 revenue reconciliation', 'vitest.revenue-db.config.ts'],
];
const user = (() => { try { return userInfo().username; } catch { return ''; } })();
const redact = (text) => {
  let out = text;
  for (const [from, to] of [[ROOT, '<repo>/'], [ROOT.replace(/[\\/]$/, ''), '<repo>'], [homedir(), '<home>']]) out = out.split(from).join(to).split(from.replace(/\\/g, '/')).join(to);
  return user.length > 2 ? out.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '<user>') : out;
};
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g');
const lines = [];
const log = (text = '') => { const clean = redact(text); lines.push(clean); console.log(clean); };
const run = (args) => {
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(ANSI, '') };
};
const summary = (output) => output.match(/Tests\s+[^\n]+/)?.[0]?.trim() ?? '';

log(`DC-064 monetization acceptance ${new Date().toISOString()} | node ${process.version} | ${process.platform}`);
let suitesOk = true;
if (!process.env.DATABASE_URL) {
  suitesOk = false;
  log('DATABASE_URL is NOT set: the PostgreSQL suites cannot run here. Set it to a loopback PostgreSQL, or use the CI run.');
} else {
  for (const [name, config] of SUITES) {
    const r = run(['node_modules/vitest/vitest.mjs', 'run', '--config', config]);
    const s = summary(r.output);
    const ran = /\d+ passed/.test(s);
    const ok = r.status === 0 && ran;
    suitesOk &&= ok;
    log(`\n===== ${name}\n${r.output.split('\n').filter((l) => /✓|×|FAIL|Tests |Test Files|Error/.test(l)).join('\n')}\n----- ${ok ? 'passed' : 'FAILED'} (${s || 'no summary'})`);
  }
}
const unit = run(['node_modules/vitest/vitest.mjs', 'run', 'tests/foundation/monetization-gate.test.ts']);
suitesOk &&= unit.status === 0;
log(`\n===== DC-064 gate tests\n----- ${unit.status === 0 ? 'passed' : 'FAILED'} (${summary(unit.output)})`);
const gate = run(['scripts/release/launch-gate.mjs']);
log(`\n===== Launch gate (exit ${gate.status}: 0 ready, 1 blocked, 2 register invalid)\n${gate.output.trimEnd()}`);
log(`\nRESULT: suites ${suitesOk ? 'ALL PASSED' : 'NOT ALL PASSED'}; launch ${gate.status === 0 ? 'READY' : 'BLOCKED'}`);
writeFileSync(LOG, lines.join('\n') + '\n');
console.log(`\nlog written to ${LOG}`);
process.exit(suitesOk && gate.status === 0 ? 0 : 1);
