// DC-033 report test. Run from the repository root after fetching every branch:
//   git fetch origin '+refs/heads/*:refs/remotes/origin/*'
//   node --test docs/evidence/dc033/
// It recomputes every figure the report takes from git and the Jira snapshot, and fails if the
// report, the slides or the evidence index state anything different.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const report = readFileSync('docs/report/final-report.md', 'utf8');
const slides = readFileSync('docs/report/presentation.md', 'utf8');
const index = readFileSync('docs/report/evidence-index.md', 'utf8');
const jira = JSON.parse(readFileSync('docs/evidence/dc033/jira-snapshot.json', 'utf8'));
const baseline = readFileSync('docs/evidence/dc033/baseline-refs.txt', 'utf8').trim().split('\n').map((l) => l.trim().split(' '));
const MAIN = '72649c3';

const isoWeek = (iso) => {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - y) / 86400000 + 1) / 7);
};
const count = (list, key) => list.reduce((m, x) => ((m[key(x)] = (m[key(x)] || 0) + 1), m), {});
// table row "| W45 | ... | 19 | 1 | ... | 8 |" -> numeric cells
const row = (text, label) => {
  const line = text.split('\n').find((l) => l.startsWith(`| ${label} |`));
  assert.ok(line, `row ${label} missing`);
  return line.split('|').slice(1, -1).map((c) => c.trim());
};

test('evidence links and references resolve', () => {
  const out = execFileSync('node', ['docs/evidence/dc033/check-links.mjs'], { encoding: 'utf8' });
  assert.match(out, /PASS/);
});

test('git figures: commits, merges and Jira comments per ISO week match report §4.2', () => {
  const shas = baseline.map(([sha]) => sha).concat(MAIN);
  for (const s of shas) git('cat-file', '-e', `${s}^{commit}`); // baseline must be fetched
  const dates = git('log', '--format=%ad', '--date=short', ...shas).trim().split('\n');
  const commits = count(dates, isoWeek);
  const merges = count(git('log', MAIN, '--first-parent', '--format=%ad', '--date=short').trim().split('\n'), isoWeek);
  const comments = count(jira.issues.flatMap((i) => i.comments.map((c) => c.created.slice(0, 10))), isoWeek);
  assert.equal(dates.length, 267);
  for (const w of [43, 44, 45, 46, 47, 48, 49, 50, 51]) {
    const cells = row(report, `W${w}`);
    assert.equal(+cells[2], commits[w] || 0, `W${w} commits`);
    assert.equal(+cells[3], merges[w] || 0, `W${w} merges`);
    assert.equal(+cells[5], comments[w] || 0, `W${w} Jira comments`);
  }
  assert.match(report, new RegExp(`${commits[51]} of ${dates.length} commits \\(${Math.round((100 * commits[51]) / dates.length)}%\\)`));
  const slideCells = row(slides, 'Commits').slice(1).map(Number);
  assert.deepEqual(slideCells, [43, 44, 45, 46, 47, 48, 49, 50, 51].map((w) => commits[w] || 0));
});

test('ticket sets: merged to main, open branches, not started', () => {
  const onMain = git('log', MAIN, '--format=%s%n%b').toLowerCase();
  const merged = ['001','002','003','004','005','006','007','008','009','010','011','012','013','014','015','016','017','018','019','020','021','022','023','024','025','026','027','028','030'];
  for (const n of merged) assert.ok(onMain.includes(`dc-${n}`) || onMain.includes(`dc${n}`), `DC-${n} not on main`);
  const open = ['029', '031', '032', '035', '036', '037', '038', '040', '041'];
  for (const n of open) {
    const ref = baseline.find(([, r]) => r.includes(`dc-${n}`));
    assert.ok(ref, `branch for DC-${n}`);
    assert.notEqual(git('rev-list', '--count', `${MAIN}..${ref[0]}`).trim(), '0', `DC-${n} branch has work beyond main`);
  }
  assert.match(report, /nine ticket branches are still open: DC-029, DC-031, DC-032, DC-035 to DC-038, DC-040 and DC-041/);
});

test('Jira figures match the snapshot', () => {
  const dc = {};
  for (const i of jira.issues) if (i.dc) dc[i.dc] = i; // later card wins (SCRUM-11 for DC-005)
  assert.equal(jira.issues.length, 83);
  assert.equal(Object.keys(dc).length, 54);
  const sum = (ks) => ks.reduce((t, k) => t + dc[k].estimateHours, 0);
  const id = (n) => `DC-${String(n).padStart(3, '0')}`;
  const merged = [...Array(28).keys()].map((n) => id(n + 1)).concat('DC-030');
  const open = [29, 31, 32, 35, 36, 37, 38, 40, 41].map(id);
  const notStarted = [34, 39, ...Array.from({ length: 13 }, (_, i) => 42 + i)].map(id);
  assert.equal(sum(Object.keys(dc)), 742);
  assert.equal(sum(merged), 332);
  assert.equal(sum(open), 142);
  assert.equal(sum(notStarted), 258);
  assert.equal(dc['DC-033'].estimateHours, 10);
  const byOwner = count(merged.flatMap((k) => Array(dc[k].estimateHours).fill(dc[k].owner)), (x) => x);
  assert.deepEqual(byOwner, { A: 114, B: 114, C: 104 });
  const notDone = merged.filter((k) => dc[k].statusCategory !== 'Done');
  assert.equal(notDone.length, 19);
  assert.deepEqual(Object.keys(dc).filter((k) => dc[k].statusCategory === 'Done' && !merged.includes(k)), ['DC-038']);
  const comments = jira.issues.flatMap((i) => i.comments);
  assert.equal(comments.length, 74);
  assert.equal(jira.issues.filter((i) => i.comments.length).length, 32);
  assert.equal(comments.filter((c) => c.mentionsReview).length, 60);
  assert.equal(jira.sprints.length, 2);
  assert.ok(jira.sprints.every((s) => s.issues === 0 && !s.goal));
  assert.equal(jira.sprints.find((s) => s.name === 'SCRUM Sprint 0').state, 'active');
  assert.deepEqual(Object.values(jira.fieldsChecked), [0, 0, 0, 0, 0]);
  for (const s of ['742 h', '332 h', '142 h', '258 h', 'A 114 h, B 114 h, C 104 h', '**19 tickets**', '74 comments on 32 issues', '60 of them concern reviews', '| Issues in project `SCRUM` | 83 |'])
    assert.ok(report.includes(s), `report states ${s}`);
  for (const s of ['| 742 |', '332 h', '142 h', '258 h', '19 merged tickets', '83 issues', '74 progress and review comments'])
    assert.ok(slides.includes(s), `slides state ${s}`);
});

test('quality figures match the DC-031 release report on its branch', () => {
  const ref = baseline.find(([, r]) => r === 'origin/arda-dc-031')[0];
  const src = git('show', `${ref}:docs/evidence/dc031/release-quality-report.md`);
  assert.match(src, /757 unit, 319 integration, 182 DB-suite tests, 39 DC-002 DB checks, 90 e2e passed/);
  assert.match(src, /Release decision: BLOCKED/);
  assert.match(src, /p95 27\.2 ms/); assert.match(src, /p95 73\.7 ms/);
  for (const doc of [report, slides]) for (const n of ['757', '319', '182', '39', '90', '27.2 ms', '73.7 ms']) assert.ok(doc.includes(n), n);
  const dc025 = readFileSync('docs/evaluation/dc025-report.md', 'utf8');
  assert.match(dc025, /37\/60 labels reachable; holdout clear 15\/32/);
  assert.match(report, /only 37 of 60 labels are reachable/);
});

test('structure follows the blueprint outlines (SCRUM-59, SCRUM-60)', () => {
  for (let n = 0; n <= 12; n++) assert.match(report, new RegExp(`^## ${n}\\. `, 'm'), `report section ${n}`);
  const blocks = slides.split(/^## Slide /m).slice(1);
  assert.equal(blocks.length, 8);
  blocks.forEach((b, i) => {
    assert.ok(b.startsWith(`${i + 1}:`), `slide ${i + 1} order`);
    for (const part of ['**Presenter:**', '**On slide', '**Evidence:**']) assert.ok(b.includes(part), `slide ${i + 1} ${part}`);
  });
});

test('honesty rules: gaps are marked, no claimed events or live demo', () => {
  for (const doc of [report, slides]) {
    for (const m of doc.matchAll(/TEAM INPUT REQUIRED[^\n]*/g)) assert.match(m[0], /M\d+/, `gap without a missing-record ID: ${m[0]}`);
    assert.doesNotMatch(doc, /https?:\/\/(?!github\.com\/Project-SENG|ostimteknik-team-l4qhdkpe\.atlassian\.net)/, 'no other URL (no live demo URL exists)');
    assert.doesNotMatch(doc, /(classification|voice) gate (passed|PASS)/i);
  }
  for (const id of report.match(/\bM\d+\b/g)) assert.match(index, new RegExp(`\\| ${id} \\|`), `${id} defined in the index`);
  assert.match(report, /\*\*No record of a sprint review/);
  assert.match(report, /\*\*Daily scrum logs: no record\.\*\*/);
  assert.match(report, /\*\*no live URL\*\*/);
});
