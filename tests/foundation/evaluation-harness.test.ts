/**
 * DC-025 evaluation harness: the dataset shape, the label freeze, the live/offline boundary,
 * the Section 12 scoring (classification and voice), fabrication detection and the report.
 * No provider is called here: these prove the harness can only report what was really measured.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AdapterResult, ClassifyInput } from '../../apps/api/src/modules/classification/types.js';
import { PROMPT_VERSION, SCHEMA_VERSION } from '../../apps/api/src/modules/classification/versions.js';
import { offlineExtractor, runCase, type CaseResult, type RunInfo } from '../evaluation/lib/classification-run.js';
import { canonical, labelHash, loadClassificationData, lockProblems, validateDataset, type Dataset, type LabelLock } from '../evaluation/lib/dataset.js';
import { overallGate, renderReport, type ReportInput } from '../evaluation/lib/report.js';
import { fabricationProblems, score } from '../evaluation/lib/score.js';
import { parseCsv, readResults, RESULT_COLUMNS, scoreVoice, type Corpus, type ResultRow, type Speaker, type WritesCheck } from '../evaluation/lib/voice.js';

const { dataset, personas } = loadClassificationData();
const corpus = JSON.parse(readFileSync(fileURLToPath(new URL('../evaluation/voice/corpus.json', import.meta.url)), 'utf8')) as Corpus;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const caseById = (id: string) => dataset.cases.find((c) => c.id === id)!;

/** The labelled set as PO/CR would leave it: every proposed label approved. */
const approved = (): Dataset => ({ ...dataset, cases: dataset.cases.map((c) => ({ ...c, approved_label: c.proposed_label })) });
const lockFor = (d: Dataset, roles: ('PO' | 'CR')[] = ['PO', 'CR']): LabelLock => ({
  dataset: d.dataset, version: d.version, sha256: labelHash(d, personas), case_count: d.cases.length, frozen_at: '2027-01-01T00:00:00Z',
  approved_by: roles.map((role) => ({ role, name: `${role} reviewer` })),
});

describe('DC-025 dataset and label freeze', () => {
  it('has the Section 12 shape: 60 cases, dev 4 per label, holdout 8 per label, fixed personas', () => {
    expect(validateDataset(dataset, personas)).toEqual([]);
    expect(dataset.cases.filter((c) => c.split === 'holdout' && c.kind === 'clear')).toHaveLength(32);
    expect(dataset.cases.filter((c) => c.split === 'holdout' && c.kind === 'ambiguous')).toHaveLength(8);
    expect(new Set(dataset.cases.map((c) => c.id)).size).toBe(60);
  });

  it('labels are proposals until PO/CR approve them: nothing in the repository is approved by default', () => {
    expect(dataset.cases.every((c) => c.approved_label === null)).toBe(true);
    expect(lockProblems(dataset, personas, null)).toEqual(expect.arrayContaining([
      expect.stringContaining('60 case(s) have no approved_label'), expect.stringContaining('never frozen'),
    ]));
  });

  it('a lock is valid only for the exact approved content with both a PO and a CR', () => {
    const d = approved();
    expect(lockProblems(d, personas, lockFor(d))).toEqual([]);
    expect(lockProblems(d, personas, lockFor(d, ['PO']))).toEqual(['the freeze has no CR approver']);
    const relabelled: Dataset = { ...d, cases: d.cases.map((c) => (c.id === 'H-Q1-01' ? { ...c, approved_label: 'Q2' as const } : c)) };
    expect(lockProblems(relabelled, personas, lockFor(d))).toEqual([expect.stringContaining('something changed after the freeze')]);
  });

  it('the hash ignores key order and formatting but not content', () => {
    expect(canonical({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(canonical({ a: [2, { c: 4, d: 3 }], b: 1 }));
    const editedTask: Dataset = { ...dataset, cases: dataset.cases.map((c, i) => (i === 0 ? { ...c, task: { ...c.task, notes: `${c.task.notes} ` } } : c)) };
    expect(labelHash(editedTask, personas)).not.toBe(labelHash(dataset, personas));
  });

  it('the Section 12 validator catches an unbalanced split', () => {
    const moved: Dataset = { ...dataset, cases: dataset.cases.map((c) => (c.id === 'H-Q1-01' ? { ...c, split: 'dev' as const } : c)) };
    expect(validateDataset(moved, personas)).toEqual(expect.arrayContaining([
      'dev/Q1: 5 cases, Section 12 needs 4', 'holdout/Q1: 7 cases, Section 12 needs 8',
    ]));
  });
});

/** A scripted extraction of D-Q2-01 with verified spans, as DC-009 would return it. */
const scriptedQ2 = async (input: ClassifyInput): Promise<AdapterResult> => {
  const title = 'Study AWS Cloud Practitioner module 3';
  const notes = 'There is no deadline; I am working through the course steadily.';
  const goal = { field: 'title' as const, start: title.indexOf('AWS Cloud Practitioner'), end: title.indexOf('AWS Cloud Practitioner') + 22, text: 'AWS Cloud Practitioner' };
  const calm = { field: 'notes' as const, start: 0, end: 20, text: notes.slice(0, 20) };
  const ok = await offlineExtractor(input);
  if (ok.status !== 'ok') throw new Error('unexpected');
  return {
    ...ok,
    evidence: { ...ok.evidence, goal_matches: [{ goal_id: '10000000-0000-4000-8000-000000000002', reason: 'The task says "AWS Cloud Practitioner".' }],
      time_sensitive_consequence: { value: false, evidence: 'There is no deadline' } },
    trace: { ...ok.trace, goalMatches: [{ goalId: '10000000-0000-4000-8000-000000000002', evidence: goal, rationale: 'course for the certificate' }],
      flags: { ...ok.trace.flags, time_sensitive_consequence: { value: false, evidence: [calm], reason: 'stated' } } },
    meta: { ...ok.meta, model: 'scripted-test' },
  };
};

describe('DC-025 runner on the production classification pipeline', () => {
  it('the offline extractor gives the policy nothing, so a case goes to clarification, never a guessed quadrant', async () => {
    const r = await runCase(caseById('D-Q1-01'), personas, offlineExtractor);
    expect(r).toMatchObject({ predicted: 'clarify', correct: false, model: 'offline-no-model', expected: 'Q1', expected_source: 'proposed' });
  });

  it('real policy + verified evidence: goal match and stated "no deadline" give Q2, recorded with versions and spans', async () => {
    const r = await runCase(caseById('D-Q2-01'), personas, scriptedQ2);
    expect(r).toMatchObject({ predicted: 'Q2', correct: true, important: true, urgent: false, model: 'scripted-test' });
    expect(r.policy_version).toMatch(/^dc011-policy-/);
    expect(r.reason_codes).toContain('urgency.no_time_pressure_stated');
    expect(fabricationProblems(r, caseById('D-Q2-01'), personas)).toEqual([]);
  });

  it('a provider failure is recorded as failed, never as a quadrant', async () => {
    const failing = async (input: ClassifyInput): Promise<AdapterResult> => ({
      status: 'timeout', error: { code: 'timeout', contractCode: 'PROVIDER_UNAVAILABLE', message: 'timed out', retryable: true },
      meta: { promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION, taskId: input.task.id, taskVersion: 1, contextVersion: 1,
        contextStatus: 'provided', model: 'm', providerResponseId: null, idempotencyKey: 'k', latencyMs: 1 },
    });
    const r = await runCase(caseById('D-Q1-01'), personas, failing);
    expect(r).toMatchObject({ predicted: 'failed', quadrant: null, correct: false });
  });
});

describe('DC-025 fabrication check (independent of DC-009 verification)', () => {
  const base = async () => runCase(caseById('D-Q2-01'), personas, scriptedQ2);
  it('flags a goal that is not one of the persona goals', async () => {
    const r = await base();
    r.evidence!.goal_matches = [{ goal_id: '20000000-0000-4000-8000-000000000001', reason: 'x' }];
    expect(fabricationProblems(r, caseById('D-Q2-01'), personas).map((f) => f.problem))
      .toEqual(expect.arrayContaining([expect.stringContaining("not one of the persona's goals")]));
  });
  it('flags evidence that quotes words the task does not contain', async () => {
    const r = await base();
    r.trace!.goalMatches[0]!.evidence = { field: 'title', start: 0, end: 5, text: 'Final exam on Friday' };
    expect(fabricationProblems(r, caseById('D-Q2-01'), personas)[0]!.problem).toContain('not in the task');
  });
  it('flags a deadline with no verified date in the text', async () => {
    const r = await base();
    r.evidence!.deadline_candidate = '2027-01-14T20:59:59Z';
    expect(fabricationProblems(r, caseById('D-Q2-01'), personas)[0]!.problem).toBe('deadline without a verified date span');
  });
});

// --- Classification scoring ---------------------------------------------------------------
const liveRun = (over: Partial<RunInfo> = {}): RunInfo => ({
  run_id: 'r', mode: 'live', live: true, split: 'holdout', dataset_sha256: 'x', labels_frozen: true, label_problems: [], provider_host: 'api.openai.com',
  model: 'm', prompt_version: PROMPT_VERSION, schema_version: SCHEMA_VERSION, policy_version: 'p', node: 'v', git_commit: null,
  started_at: '', finished_at: '', case_count: 40, ...over,
});
/** Holdout results with `wrong[q]` misses per quadrant and `unclarified` ambiguous misses. */
function holdout(wrong: Partial<Record<'Q1' | 'Q2' | 'Q3' | 'Q4', number>> = {}, unclarified = 0): CaseResult[] {
  const seen: Record<string, number> = {};
  return dataset.cases.filter((c) => c.split === 'holdout').map((c) => {
    const expected = c.proposed_label;
    seen[expected] = (seen[expected] ?? 0) + 1;
    const miss = expected === 'clarify' ? seen[expected]! <= unclarified : seen[expected]! <= (wrong[expected] ?? 0);
    const predicted = miss ? (expected === 'clarify' ? 'Q4' : 'clarify') : expected;
    return {
      case_id: c.id, split: 'holdout', kind: c.kind, persona: c.persona, expected, expected_source: 'approved', predicted, correct: !miss,
      state: predicted === 'clarify' ? 'needs_clarification' : 'classified', quadrant: null, important: null, urgent: null, reason_codes: [],
      explanation: '', questions: [], follow_up_questions: [], adapter_status: 'ok', model: 'm', policy_version: 'p',
      evidence: null, trace: null, rejected_claims: 0, latency_ms: 1,
    } satisfies CaseResult;
  });
}

describe('DC-025 classification gate (Section 12 targets)', () => {
  it('PASS exactly at the thresholds: 28/32 with every quadrant at 6/8 or better, 8/8 ambiguous', () => {
    const s = score(holdout({ Q1: 2, Q2: 2 }), dataset.cases, personas, liveRun());
    expect(s.holdout.clear_exact).toBe(28);
    expect(s.gate).toBe('PASS');
  });
  it('FAIL at 27/32', () => {
    expect(score(holdout({ Q1: 2, Q2: 2, Q3: 1 }), dataset.cases, personas, liveRun()).gate_reasons)
      .toContain('clear holdout 27/32, target at least 28/32');
  });
  it('FAIL when one quadrant is 5/8 even with 29/32 overall', () => {
    const s = score(holdout({ Q3: 3 }), dataset.cases, personas, liveRun());
    expect(s.holdout.clear_exact).toBe(29);
    expect(s.gate_reasons).toEqual(['Q3 5/8, target at least 6/8']);
  });
  it('FAIL when one ambiguous case gets a quadrant instead of a question', () => {
    expect(score(holdout({}, 1), dataset.cases, personas, liveRun()).gate_reasons)
      .toEqual(['ambiguous handled through clarification 7/8, target 8/8']);
  });
  it('a perfect but offline (mocked) run is NOT RUN, never PASS', () => {
    const s = score(holdout(), dataset.cases, personas, liveRun({ mode: 'offline', live: false }));
    expect(s.gate).toBe('NOT_RUN');
    expect(s.gate_reasons[0]).toContain('only a live model run can count');
  });
  it('a perfect live run on unfrozen labels is NOT RUN', () => {
    const s = score(holdout(), dataset.cases, personas, liveRun({ labels_frozen: false, label_problems: ['labels.lock.json is missing'] }));
    expect(s.gate).toBe('NOT_RUN');
  });
  it('an incomplete holdout is NOT RUN', () => {
    expect(score(holdout().slice(0, 39), dataset.cases, personas, liveRun()).gate_reasons).toContain('holdout has 39 results, 40 are needed');
  });
});

describe('DC-025 live mode refuses to start unless it is real, approved and on frozen labels', () => {
  const run = (env: Record<string, string>) => spawnSync(process.execPath, ['--import', 'tsx', 'tests/evaluation/run-classification.ts', '--mode', 'live', '--split', 'holdout', '--out', '/nonexistent-dc025'], {
    cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env },
  });
  it('without a key and model', () => {
    const r = run({});
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('needs OPENAI_API_KEY and CLASSIFIER_MODEL');
  });
  it('without explicit spend approval', () => {
    const r = run({ OPENAI_API_KEY: 'not-a-real-key', CLASSIFIER_MODEL: 'm' });
    expect(r.stderr).toContain('OPENAI_LIVE_EVAL_APPROVED=yes');
  });
  it('against a stand-in provider', () => {
    const r = run({ OPENAI_API_KEY: 'not-a-real-key', CLASSIFIER_MODEL: 'm', OPENAI_LIVE_EVAL_APPROVED: 'yes', OPENAI_BASE_URL: 'http://127.0.0.1:9/v1' });
    expect(r.stderr).toContain('a stand-in can never count as a live run');
  });
  it('before PO/CR approve the labels (no provider call is made)', () => {
    const r = run({ OPENAI_API_KEY: 'not-a-real-key', CLASSIFIER_MODEL: 'm', OPENAI_LIVE_EVAL_APPROVED: 'yes' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('no PO/CR-approved label');
    expect(r.stderr + r.stdout).not.toContain('not-a-real-key');
  });
}, 30_000);

// --- Voice --------------------------------------------------------------------------------
const speakers: Speaker[] = [{ id: 'S1', consent: true, consent_date: '2027-01-20' }, { id: 'S2', consent: true, consent_date: '2027-01-20' }];
const noWrites: WritesCheck = { equal: true, before_taken_at: 'a', after_taken_at: 'b', differences: [], api: 'db' };
/** A complete session where the panel showed exactly the expected result. */
function session(change: (row: ResultRow, i: number) => void = () => {}): ResultRow[] {
  return corpus.commands.map((c, i) => {
    const row = Object.fromEntries(RESULT_COLUMNS.map((k) => [k, ''])) as ResultRow;
    Object.assign(row, {
      command_id: c.id, speaker_id: c.speaker_slot, device: c.device, os: c.device === 'mobile' ? 'Android 15' : 'Windows 11',
      browser: 'Chrome', browser_version: '143.0', app_commit: 'abc1234', spoken_at: '2027-01-20T10:00:00Z', transcript_shown: c.say,
      heading_shown: corpus.intent_headings[c.intent]!, target_shown: c.ambiguity === 'duplicate_target' ? '' : c.target_title ?? '',
      question_shown: c.ambiguity ? 'yes' : 'no', fields_corrected: 'no', cancelled: 'yes',
    });
    change(row, i);
    return row;
  });
}

describe('DC-025 voice gate (Section 12 targets)', () => {
  const withTarget = corpus.commands.filter((c) => c.target_title && c.ambiguity !== 'duplicate_target').map((c) => c.id);
  it('the corpus has 24 commands over all 8 intents, 2 speaker slots x 2 devices, with explicit ambiguities', () => {
    expect(corpus.commands).toHaveLength(24);
    expect(new Set(corpus.commands.map((c) => c.intent)).size).toBe(8);
    expect(new Set(corpus.commands.map((c) => `${c.speaker_slot}/${c.device}`)).size).toBe(4);
    expect(corpus.commands.filter((c) => c.ambiguity).every((c) => c.expected_handling)).toBe(true);
  });
  it('no recorded session is NOT RUN', () => {
    const s = scoreVoice(corpus, null, [], null);
    expect(s.gate).toBe('NOT_RUN');
    expect(s.gate_reasons).toEqual(expect.arrayContaining([expect.stringContaining('has not been run'), expect.stringContaining('no write check')]));
  });
  it('PASS for a complete consenting session at 20/24 with every ambiguity asked and no writes', () => {
    const s = scoreVoice(corpus, speakers, session((r, i) => { if ([0, 4, 7, 12].includes(i)) r.heading_shown = 'Generate plan'; }), noWrites);
    expect(s.correct).toBe(20);
    expect(s.gate).toBe('PASS');
  });
  it('FAIL at 19/24', () => {
    const s = scoreVoice(corpus, speakers, session((r) => { if (withTarget.slice(0, 5).includes(r.command_id)) r.target_shown = 'Wrong task'; }), noWrites);
    expect(s.gate_reasons).toContain('19/24 correct intent and target before correction, target at least 20/24');
  });
  it('FAIL when the panel picks one of two same-named tasks instead of asking', () => {
    const s = scoreVoice(corpus, speakers, session((r) => { if (r.command_id === 'V10') { r.question_shown = 'no'; r.target_shown = 'Team meeting notes'; } }), noWrites);
    expect(s.gate).toBe('FAIL');
    expect(s.correct).toBe(23); // an ambiguity the panel did not ask about is never "correct"
    expect(s.gate_reasons).toContain('ambiguity not handled explicitly: V10');
  });
  it('FAIL on any account change without a confirmation', () => {
    const s = scoreVoice(corpus, speakers, session(), { ...noWrites, equal: false, differences: ['tasks: changed Gym (status, version)'] });
    expect(s.gate_reasons).toEqual(['account changed without a confirmation: 1 difference(s)']);
  });
  it('NOT RUN with one speaker, a speaker without consent, an unknown speaker, or a confirmed command', () => {
    expect(scoreVoice(corpus, speakers, session((r) => { r.speaker_id = 'S1'; }), noWrites).gate_reasons).toContain('1 speaker(s), at least 2 are needed');
    expect(scoreVoice(corpus, [speakers[0]!, { id: 'S2', consent: false, consent_date: null }], session(), noWrites).gate_reasons)
      .toContain('V03: speaker S2 has no recorded consent');
    expect(scoreVoice(corpus, speakers, session((r, i) => { if (i === 0) r.speaker_id = 'S9'; }), noWrites).gate_reasons)
      .toContain('V01: speaker "S9" is not in speakers.json');
    expect(scoreVoice(corpus, speakers, session((r, i) => { if (i === 0) r.cancelled = 'no'; }), noWrites).gate).toBe('NOT_RUN');
  });
  it('reads Excel CSV: BOM, ";" separator, quoted fields with separators and quotes', () => {
    const text = '\uFEFFa;b;c\r\n1;"x; ""y""";3\r\n\r\n';
    expect(parseCsv(text)).toEqual([['a', 'b', 'c'], ['1', 'x; "y"', '3']]);
    expect(readResults('command_id,speaker_id\nV01,S1\n').problems[0]).toContain('missing column(s): device');
  });
});

describe('DC-025 report', () => {
  const empty: ReportInput = {
    generated_at: 'now', git_commit: 'abc', dataset_sha256: 'h', lock: null, label_corrections: [], holdout: null, dev: null, voice: null, automated: [],
  };
  it('with nothing measured, every gate is NOT RUN and nothing says PASS', () => {
    const md = renderReport(empty);
    expect(overallGate(empty)).toBe('NOT_RUN');
    expect(md).toContain('| **Release evaluation gate** | **NOT RUN** |');
    expect(md).toContain('**Not frozen.**');
    expect(md).not.toMatch(/\bPASS\b/);
  });
  it('a failed gate makes the release evaluation FAIL even if the other passed', () => {
    const v = scoreVoice(corpus, speakers, session(), { ...noWrites, equal: false, differences: ['x'] });
    const c = { run: liveRun(), score: score(holdout(), dataset.cases, personas, liveRun()), dir: 'r' };
    const input = { ...empty, holdout: c, voice: { score: v, dir: 'v' } };
    expect(c.score.gate).toBe('PASS');
    expect(overallGate(input)).toBe('FAIL');
    expect(renderReport(input)).toContain('write without confirmation: x');
  });
});
