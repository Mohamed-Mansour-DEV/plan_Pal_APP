/**
 * DC-074: the commercial release acceptance matrix and the worst-case unit economics.
 * The matrix must point at evidence that exists and at blockers that are registered; the economics report in
 * docs/evidence/dc074 must be what the code defaults produce today (no stale numbers).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module script, no types
import { MATRIX } from '../../scripts/release/commercial-matrix.mjs';
// @ts-expect-error plain ES module script, no types
import { breakEven, report, tierWorstCase, worstJobMicros } from '../../scripts/release/unit-economics.mjs';

type Evidence = { kind: 'db' | 'unit' | 'e2e' | 'mobile' | 'gate'; suite?: string; filter?: string; spec?: string; file?: string; path?: string };
type Row = { id: string; item: string; evidence: Evidence[]; blockedBy: string[] };
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts as Record<string, string>;
const register = JSON.parse(read('docs/evidence/dc064/blockers.json')) as { blockers: { id: string; state: string }[] };
const rows = MATRIX as Row[];

/** Test files a `test:*:db` vitest script runs (its config's include folder). */
function suiteFiles(suite: string): string[] {
  const config = scripts[suite]!.match(/--config (\S+)/)?.[1];
  if (!config) return [];
  const folder = read(config).match(/include:\s*\[\s*'([^'*]+)\//)?.[1];
  if (!folder) return [];
  return readdirSync(path.join(ROOT, folder)).filter((f) => /\.test\.m?[jt]s$/.test(f)).map((f) => read(path.join(folder, f)));
}

describe('DC-074 acceptance matrix', () => {
  it('covers every acceptance item of the ticket, once each', () => {
    const items = rows.map((r) => r.item);
    for (const needed of ['Free task-to-schedule journey with provider calls disabled', 'Hard budget limits under concurrency', 'Paid AI and voice flows',
      'Single-period referral renewal', 'Tenant isolation', 'Refunds', 'Account restore', 'No ads on both paid tiers; ads generate no grants',
      'Billing for all tiers and periods, and packs', 'Templates', 'Institution licenses', 'Worst-case unit economics', 'Actual visual QA',
      'Privacy declarations, support playbooks, revenue reports and release manifest', 'No unresolved commercial release blockers']) {
      expect(items.filter((i) => i.startsWith(needed)), needed).toHaveLength(1);
    }
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it('points only at evidence that exists', () => {
    for (const row of rows) {
      for (const e of row.evidence) {
        if (e.kind === 'db') expect(scripts[e.suite!], `${row.id} ${e.suite}`).toBeDefined();
        if (e.kind === 'e2e') expect(existsSync(path.join(ROOT, e.spec!)), `${row.id} ${e.spec}`).toBe(true);
        if (e.kind === 'unit') expect(existsSync(path.join(ROOT, e.file!)), `${row.id} ${e.file}`).toBe(true);
        if (e.kind === 'mobile') expect(existsSync(path.join(ROOT, 'apps/mobile', e.path!)), `${row.id} ${e.path}`).toBe(true);
      }
    }
  });

  it('every name filter matches at least one test in its suite (a filter that matches nothing would pass vacuously)', () => {
    for (const row of rows) {
      for (const e of row.evidence.filter((x) => x.kind === 'db' && x.filter)) {
        const tests = suiteFiles(e.suite!).flatMap((text) => text.match(/\bit(?:\.each\([^)]*\))?\(\s*[`'"][^\n]*/g) ?? []);
        expect(tests.some((t) => t.includes(e.filter!)), `${row.id} ${e.suite} -t "${e.filter}"`).toBe(true);
      }
    }
  });

  it('names only registered blockers, and items that need owner evidence say so', () => {
    const ids = new Set(register.blockers.map((b) => b.id));
    for (const row of rows) for (const id of row.blockedBy) if (id !== '*') expect(ids.has(id), `${row.id} ${id}`).toBe(true);
    expect(rows.find((r) => r.item === 'Actual visual QA')!.evidence).toEqual([]);
    expect(rows.find((r) => r.item.startsWith('Paid AI'))!.blockedBy).toContain('B-15');
  });
});

describe('DC-074 worst-case unit economics', () => {
  it('uses the request bounds: the worst AI job is the classification bound at the assumed prices', () => {
    expect(worstJobMicros()).toBe(3_000 * 2.5 + 1_500 * 10); // 22,500 micro-USD
  });

  it('matches the worst cases the DC-065 budget policy was sized against', () => {
    expect(tierWorstCase('pro')).toMatchObject({ byAllowanceMicros: 7_110_000, ceilingMicros: 9_000_000, worstMicros: 7_110_000 });
    expect(tierWorstCase('pro_plus')).toMatchObject({ byAllowanceMicros: 23_580_000, ceilingMicros: 30_000_000, worstMicros: 23_580_000 });
  });

  it('a lower money ceiling, not the allowance, bounds the worst case', () => {
    const plan = { pro: { ai_job: 300, audio_second: 3_600 }, pro_plus: { ai_job: 1_000, audio_second: 10_800 } };
    const policy = { request: { command: { maxInputTokens: 3_000, maxOutputTokens: 1_500, maxAudioSeconds: 0 } }, owner: { perClass: { pro: { moneyMicrosPerMonth: 1_000_000 } } } };
    expect(tierWorstCase('pro', plan, policy).worstMicros).toBe(1_000_000);
  });

  it('break-even divides by the payout share and the discount', () => {
    expect(breakEven(7_000_000, 0.3)).toBeCloseTo(10, 10);
    expect(breakEven(7_000_000, 0.3, 0.3)).toBeCloseTo(10 / 0.7, 10);
  });

  it('the committed report is what the code produces today', () => {
    expect(read('docs/evidence/dc074/unit-economics.md').replace(/\r\n/g, '\n')).toBe(report());
  });
});
