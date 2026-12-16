/**
 * DC-025: run evaluation cases through the PRODUCTION classification pipeline:
 *   classifyTask (DC-010 service) -> extractEvidence (DC-009 adapter, live model) -> verification -> policy.
 * Only the storage ports are in memory (task, profile, availability, save). No database is touched.
 *
 * Every result records the exact model, prompt, schema and policy versions and the raw evidence,
 * with provider identifiers removed (redacted). Nothing in a result can contain the API key.
 */
import { randomUUID } from 'node:crypto';
import { classifyTask, type ClassificationServiceDeps } from '../../../apps/api/src/modules/classification/policy-service.js';
import { localToUtc } from '../../../apps/api/src/modules/classification/dates.js';
import { PROMPT_VERSION, SCHEMA_VERSION } from '../../../apps/api/src/modules/classification/versions.js';
import type { AdapterResult, ClassifyInput, ContractEvidence, EvidenceTrace } from '../../../apps/api/src/modules/classification/types.js';
import { expectedLabel, type EvalCase, type Label, type Persona, type Personas } from './dataset.js';

export type Extractor = (input: ClassifyInput) => Promise<AdapterResult>;
export type Predicted = Label | 'failed';

export interface CaseResult {
  case_id: string;
  split: 'dev' | 'holdout';
  kind: 'clear' | 'ambiguous';
  persona: string;
  expected: Label;
  expected_source: 'approved' | 'proposed';
  predicted: Predicted;
  correct: boolean;
  state: string;
  quadrant: string | null;
  important: boolean | null;
  urgent: boolean | null;
  reason_codes: string[];
  explanation: string;
  questions: string[];
  follow_up_questions: string[];
  adapter_status: string;
  model: string | null;
  policy_version: string | null;
  evidence: ContractEvidence | null;
  /** Verified spans behind each evidence value (from DC-009 verification), for the fabrication check. */
  trace: EvidenceTrace | null;
  rejected_claims: number;
  latency_ms: number;
}

const DAY = 86_400_000;

/** Stable per-case ids so a case keeps the same task and owner ids in every run. */
function stableUuid(seed: string, prefix: string) {
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const hex = (h.toString(16).padStart(8, '0') + seed.length.toString(16).padStart(4, '0')).slice(0, 12);
  return `${prefix}-0000-4000-8000-${hex}`;
}

/** Free time: the case's own windows, or weekdays 09:00-18:00 local for 30 days. */
export function availabilityFor(c: EvalCase, persona: Persona, now: Date) {
  const tz = persona.timezone;
  if (c.availability_local) {
    return c.availability_local.map(([a, b]) => ({
      start_at: localToUtc(a.slice(0, 10), a.slice(11, 16), tz), end_at: localToUtc(b.slice(0, 10), b.slice(11, 16), tz),
    }));
  }
  const intervals: { start_at: string; end_at: string }[] = [];
  for (let d = 0; d < 30; d++) {
    const day = new Date(now.getTime() + d * DAY);
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
      .formatToParts(day);
    const get = (t: string) => local.find((p) => p.type === t)!.value;
    if (['Sat', 'Sun'].includes(get('weekday'))) continue;
    const date = `${get('year')}-${get('month')}-${get('day')}`;
    intervals.push({ start_at: localToUtc(date, '09:00', tz), end_at: localToUtc(date, '18:00', tz) });
  }
  return intervals;
}

function deps(c: EvalCase, persona: Persona, now: Date, extract: Extractor, captured: { result: AdapterResult | null }): ClassificationServiceDeps {
  const owner = stableUuid(c.persona, 'aaaaaaaa');
  const taskId = stableUuid(c.id, 'bbbbbbbb');
  const due = c.task.due_local ? localToUtc(c.task.due_local.slice(0, 10), c.task.due_local.slice(11, 16), persona.timezone) : null;
  const intervals = availabilityFor(c, persona, now);
  return {
    async loadTask() {
      return { id: taskId, owner_id: owner, version: 1, title: c.task.title, notes: c.task.notes, consequence: c.task.consequence,
        duration_minutes: c.task.duration_minutes, due_at: due, goal_id: null, status: 'open' as const };
    },
    async loadProfile() {
      return { owner_id: owner, timezone: persona.timezone, context_version: 1,
        goals: persona.goals.map((g) => ({ ...g, active: true })), responsibilities: persona.responsibilities.map((r) => ({ ...r, active: true })) };
    },
    async loadClassificationState() { return null; },
    async extractEvidence(input) {
      const result = await extract(input);
      captured.result = result;
      return result;
    },
    async getAvailabilitySnapshot(ownerId, fromUtc, toUtc) {
      const from = Date.parse(fromUtc); const to = Date.parse(toUtc);
      return { owner_id: ownerId, timezone: persona.timezone, version: 1,
        intervals: intervals.filter((i) => Date.parse(i.end_at) > from && Date.parse(i.start_at) < to).map((i, n) => ({
          id: stableUuid(`${c.id}/availability/${n}`, 'cccccccc'), owner_id: ownerId, version: 1,
          start_at: new Date(Math.max(Date.parse(i.start_at), from)).toISOString().replace(/\.\d{3}Z$/, 'Z'),
          end_at: new Date(Math.min(Date.parse(i.end_at), to)).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        })) };
    },
    async getReservedBlocks() { return []; },
    async saveClassification() { return 'saved' as const; },
    now: () => now,
  };
}

export async function runCase(c: EvalCase, personas: Personas, extract: Extractor): Promise<CaseResult> {
  const persona = personas.personas[c.persona]!;
  const now = new Date(personas.reference_now);
  const captured: { result: AdapterResult | null } = { result: null };
  const started = performance.now();
  const outcome = await classifyTask(deps(c, persona, now, extract, captured), stableUuid(c.persona, 'aaaaaaaa'), stableUuid(c.id, 'bbbbbbbb'));
  const latency_ms = Math.round(performance.now() - started);
  if (outcome.outcome === 'not_found' || outcome.outcome === 'stale') throw new Error(`${c.id}: unexpected outcome ${outcome.outcome}`);
  const { classification } = outcome;
  const predicted: Predicted = outcome.outcome === 'failed' ? 'failed'
    : outcome.outcome === 'needs_clarification' ? 'clarify' : (classification.quadrant as Label);
  const expected = expectedLabel(c);
  const adapter = captured.result;
  return {
    case_id: c.id, split: c.split, kind: c.kind, persona: c.persona,
    expected: expected.label, expected_source: expected.source,
    predicted, correct: predicted === expected.label,
    state: classification.state, quadrant: classification.quadrant,
    important: classification.important, urgent: classification.urgent,
    reason_codes: classification.reason_codes, explanation: classification.explanation,
    questions: outcome.questions.map((q) => q.question),
    follow_up_questions: outcome.follow_up_questions.map((q) => q.question),
    adapter_status: adapter?.status ?? 'not_called',
    model: classification.model_id, policy_version: classification.policy_version,
    evidence: classification.evidence,
    trace: adapter && 'trace' in adapter ? adapter.trace : null,
    rejected_claims: adapter && 'rejected' in adapter ? adapter.rejected.length : 0,
    latency_ms,
  };
}

export interface RunInfo {
  run_id: string;
  mode: 'live' | 'offline';
  /** Only a live run can ever count towards the release gate. */
  live: boolean;
  split: 'dev' | 'holdout' | 'all';
  dataset_sha256: string;
  labels_frozen: boolean;
  label_problems: string[];
  provider_host: string | null;
  model: string | null;
  prompt_version: string;
  schema_version: string;
  policy_version: string | null;
  node: string;
  git_commit: string | null;
  started_at: string;
  finished_at: string | null;
  case_count: number;
}

export const versions = { prompt_version: PROMPT_VERSION, schema_version: SCHEMA_VERSION };
export const newRunId = (mode: string, split: string) =>
  `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}_${mode}_${split}_${randomUUID().slice(0, 8)}`;

/**
 * An offline extractor for wiring checks: it reports no evidence at all, so every case goes to the
 * policy with nothing to go on. Its results are labelled offline and can never count as live.
 */
export const offlineExtractor: Extractor = async (input) => ({
  status: 'ok',
  evidence: {
    goal_matches: [], critical_obligation: { value: null, evidence: null }, explicit_low_impact: { value: null, evidence: null },
    deadline_candidate: null, time_sensitive_consequence: { value: null, evidence: null }, duration_candidate_minutes: null, ambiguities: [],
  },
  trace: {
    goalMatches: [], deadline: null, otherDates: [], duration: null,
    flags: {
      critical_obligation: { value: null, evidence: [], reason: 'offline' },
      explicit_low_impact: { value: null, evidence: [], reason: 'offline' },
      time_sensitive_consequence: { value: null, evidence: [], reason: 'offline' },
    },
  },
  questions: [], rejected: [],
  meta: { promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION, taskId: input.task.id, taskVersion: input.task.version,
    contextVersion: input.context.version, contextStatus: input.context.status, model: 'offline-no-model', providerResponseId: null,
    idempotencyKey: 'offline', latencyMs: 0 },
});
