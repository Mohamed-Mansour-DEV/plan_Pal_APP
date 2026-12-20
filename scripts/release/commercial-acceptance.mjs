/**
 * DC-074 commercial release acceptance run.
 *
 *   node --env-file-if-exists=.env scripts/release/commercial-acceptance.mjs [--json <file>]
 *
 * Runs the evidence of every row in scripts/release/commercial-matrix.mjs once, then the DC-064 launch gate, and
 * prints one verdict per acceptance item:
 *   ACCEPTED                   all evidence passed and no blocker of the item is open
 *   PASSED LOCALLY, BLOCKED    all evidence passed, but an open blocker still needs owner or store evidence
 *   FAILED                     some evidence failed
 *   NOT RUN                    some evidence could not run here (no DATABASE_URL, no browser, no mobile dependencies)
 * The log goes to dc074-acceptance.txt in your home folder (repository folder, home folder and user name hidden).
 * Exit 0 only when every item is ACCEPTED. With today's blockers that is not possible, by design.
 *
 * Needs: DATABASE_URL on a loopback PostgreSQL for the db and e2e rows; Chrome or Chromium for e2e
 * (PLAYWRIGHT_CONFIG may name another config); apps/mobile dependencies for the mobile rows (optional).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MATRIX } from './commercial-matrix.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOG = path.join(homedir(), 'dc074-acceptance.txt');
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g');
const user = (() => { try { return userInfo().username; } catch { return ''; } })();
const redact = (text) => {
  let out = text;
  for (const [from, to] of [[ROOT, '<repo>/'], [ROOT.replace(/[\\/]$/, ''), '<repo>'], [homedir(), '<home>']]) out = out.split(from).join(to).split(from.replace(/\\/g, '/')).join(to);
  // Never print a database password: connection strings and serialized pg clients carry it.
  if (process.env.DATABASE_URL) out = out.split(process.env.DATABASE_URL).join('<DATABASE_URL>');
  out = out.replace(/(postgres(?:ql)?:\/\/[^:\s/@]+:)[^@\s]+@/gi, '$1<redacted>@').replace(/(password:\s*)'[^']*'/gi, "$1'<redacted>'");
  return user.length > 2 ? out.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '<user>') : out;
};
const lines = [];
const log = (text = '') => { const clean = redact(text); lines.push(clean); console.log(clean); };
const run = (args, cwd = ROOT) => {
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: process.env.CI ?? '' }, maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(ANSI, '') };
};
const scripts = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
const hasDb = Boolean(process.env.DATABASE_URL);
const hasMobile = existsSync(path.join(ROOT, 'apps/mobile/node_modules/jest'));

/** The node arguments of a `test:*:db` script, without the `node` and env-file flags. */
function scriptArgs(name) {
  const command = scripts[name];
  if (!command) throw new Error(`package.json has no script ${name}`);
  return command.split(/\s+/).filter((part, i) => !(i === 0 && part === 'node') && !part.startsWith('--env-file'));
}

function summary(output) {
  return output.match(/^\s*Tests\s+[^\n]+/m)?.[0]?.trim() ?? output.match(/(\d+) passed[^\n]*/)?.[0]?.trim() ?? output.match(/[^\n]*checks passed[^\n]*/)?.[0]?.trim() ?? '';
}

const cache = new Map();
function runEvidence(e) {
  const key = JSON.stringify(e);
  if (cache.has(key)) return cache.get(key);
  let result;
  if ((e.kind === 'db' || e.kind === 'e2e') && !hasDb) result = { status: 'not run', detail: 'DATABASE_URL not set' };
  else if (e.kind === 'mobile' && !hasMobile) result = { status: 'not run', detail: 'apps/mobile dependencies not installed' };
  else {
    let r;
    if (e.kind === 'db') {
      const args = scriptArgs(e.suite);
      const vitest = args.some((a) => a.includes('vitest'));
      r = run([...args, ...(e.filter && vitest ? ['-t', e.filter] : [])]);
    } else if (e.kind === 'unit') r = run(['node_modules/vitest/vitest.mjs', 'run', e.file]);
    else if (e.kind === 'e2e') r = run(['scripts/run-e2e.mjs', ...(process.env.PLAYWRIGHT_CONFIG ? ['--config', process.env.PLAYWRIGHT_CONFIG] : []), e.spec, '--reporter=line']);
    else if (e.kind === 'mobile') r = run(['node_modules/jest/bin/jest.js', '--ci', e.path], path.join(ROOT, 'apps/mobile'));
    else if (e.kind === 'gate') r = run(['scripts/release/launch-gate.mjs']);
    if (e.kind === 'gate') result = { status: r.status === 2 ? 'failed' : 'passed', detail: r.status === 0 ? 'READY' : r.status === 1 ? 'BLOCKED' : 'register invalid', output: r.output };
    else {
      const s = summary(r.output);
      const ran = /[1-9]\d* passed|checks passed/.test(s) || /\b[1-9]\d* passed\b/.test(r.output);
      result = { status: r.status === 0 && ran ? 'passed' : 'failed', detail: s || (r.status === 0 ? 'no tests matched' : 'failed'), output: r.output };
    }
  }
  cache.set(key, result);
  return result;
}

const register = JSON.parse(readFileSync(path.join(ROOT, 'docs/evidence/dc064/blockers.json'), 'utf8'));
const openIds = new Set(register.blockers.filter((b) => b.state === 'open').map((b) => b.id));
const title = new Map(register.blockers.map((b) => [b.id, b.title]));

log(`DC-074 commercial release acceptance ${new Date().toISOString()} | node ${process.version} | ${process.platform}`);
log(`DATABASE_URL ${hasDb ? 'set' : 'NOT set (db and e2e rows are NOT RUN)'} | mobile dependencies ${hasMobile ? 'installed' : 'not installed (mobile rows NOT RUN)'}`);
const results = [];
for (const row of MATRIX) {
  const evidence = row.evidence.map((e) => ({ ...e, ...runEvidence(e) }));
  const blockers = row.blockedBy.includes('*') ? [...openIds] : row.blockedBy.filter((id) => openIds.has(id));
  const failed = evidence.some((e) => e.status === 'failed');
  const notRun = evidence.some((e) => e.status === 'not run') || evidence.length === 0;
  const verdict = failed ? 'FAILED' : notRun ? (evidence.length === 0 ? 'NOT RUN (owner evidence only)' : 'NOT RUN') : blockers.length ? 'PASSED LOCALLY, BLOCKED' : 'ACCEPTED';
  results.push({ id: row.id, item: row.item, verdict, blockers, evidence: evidence.map((e) => { const { output: _output, ...rest } = e; void _output; return rest; }) });
  log(`\n${row.id} ${row.item}\n  verdict: ${verdict}${blockers.length ? `  (open: ${blockers.join(', ')})` : ''}`);
  for (const e of evidence) log(`  - [${e.status}] ${e.kind} ${e.suite ?? e.spec ?? e.file ?? e.path ?? 'launch gate'}${e.filter ? ` -t "${e.filter}"` : ''}: ${e.detail}${e.note ? `  (${e.note})` : ''}`);
  for (const e of evidence) if (e.status === 'failed' && e.output) log(`    output (last lines):\n${e.output.trimEnd().split('\n').slice(-25).map((l) => '      ' + l).join('\n')}`);
}
log('\nOpen blockers (docs/evidence/dc064/blockers.json):');
for (const id of openIds) log(`  ${id}: ${title.get(id)}`);
const counts = results.reduce((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {});
log(`\nRESULT: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}. Commercial release ${results.every((r) => r.verdict === 'ACCEPTED') ? 'ACCEPTED' : 'NOT ACCEPTED'}.`);
writeFileSync(LOG, lines.join('\n') + '\n');
const jsonAt = process.argv.indexOf('--json');
if (jsonAt >= 0 && process.argv[jsonAt + 1]) writeFileSync(process.argv[jsonAt + 1], JSON.stringify({ generated_at: new Date().toISOString(), results, open_blockers: [...openIds] }, null, 2) + '\n');
console.log(`\nlog written to ${redact(LOG)}`); // redacted like the log itself: no user name in the path
process.exit(results.every((r) => r.verdict === 'ACCEPTED') ? 0 : 1);
