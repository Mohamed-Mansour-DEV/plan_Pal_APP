/**
 * DC-011: clarification, override and refresh lifecycle (PostgreSQL).
 *
 * Every path re-evaluates with the deterministic DC-010 policy over the STORED
 * evidence. No path here calls a provider, so clarification, priority changes
 * and refreshes cost nothing and work the same for every plan. A new provider
 * extraction is only needed after the task's text changes; that is DC-010's
 * classify path.
 *
 *  - PATCH /tasks/:id/priority  independent importance/urgency locks; a value
 *    locks its dimension; `<dimension>_lock: false` returns it to automatic.
 *  - POST  /tasks/:id/clarify   answers to the open questions become task
 *    fields (deadline, duration, goal) or stored answers, then the policy runs.
 *  - Context invalidation       after a task edit (afterTaskEdit) or a profile
 *    change (stale / context_version), unlocked dimensions are re-evaluated;
 *    locks always survive.
 *  - Time-based refresh         on access when due (GET /tasks/:id) and by the
 *    daily job (refreshDueClassifications); an automatic change explains itself.
 *  - Bounded history            every outcome or lock change is recorded, newest
 *    HISTORY_LIMIT entries kept.
 *  - Schedule blocks are never read for writing or moved here: a quadrant change
 *    does not move the calendar (Blueprint 4.5).
 *
 * Lock order on every path: user_profiles -> tasks -> classifications ->
 * classification_inputs, the same order as task/profile editing and DC-010.
 */
import {
  classify, DEFAULT_POLICY_CONFIG, interpretAnswer, mapQuadrant, nextRefreshAt, QUADRANT_LABEL,
  type AnswerEffect, type OpenQuestion, type PolicyConfig, type PolicyInput, type PolicyResult, type Quadrant,
} from '@plan-pal/domain/classification';
import type { FastifyInstance } from 'fastify';
import type { DatabaseDependency } from '../../database.js';
import {
  applyAnswerOverrides, type Classification, type ServiceQuestion, type ServiceTask,
} from '../classification/policy-service.js';
import type { ContractUserProfile } from '../classification/contract.js';
import {
  readProfileContext, readReservedBlocks, readTaskForClassification,
  recordClassificationChange, utc, type ChangeCause,
} from './classifications.js';
import { readAvailabilitySnapshot } from './availability.js';
import { checkVersion, DomainError, lockProfile, missing, route, type Client } from './http.js';

const validation = (message: string) => new DomainError(422, 'VALIDATION_ERROR', message);
const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const MAX_EXPLANATION = 2000;

/** Stored DC-011 inputs (`classification_inputs`). */
interface Inputs {
  consequence_times: string[];
  timing_questions: OpenQuestion[];
  duration_questions: OpenQuestion[];
  evidence_outdated: boolean;
  open_questions: ServiceQuestion[];
  no_deadline: boolean;
  no_time_sensitive_consequence: boolean;
  stated_important: boolean | null;
  stated_urgent: boolean | null;
  answered_consequence_at: string | null;
  ignore_text_deadline: boolean;
  ignore_text_consequence: boolean;
  refresh_due_at: string | null;
}

interface Loaded {
  owner: string;
  task: ServiceTask;
  profile: ContractUserProfile;
  row: Classification;
  inputs: Inputs;
}

// ---------------------------------------------------------------------------
// Reading (the caller holds the profile and task locks)
// ---------------------------------------------------------------------------

async function readRow(client: Client, owner: string, taskId: string): Promise<Classification> {
  const { rows } = await client.query<Classification>(`
    SELECT task_id, important, urgent, quadrant, state, source, explanation, reason_codes, evidence_refs, evidence,
      policy_version, context_version::float8 AS context_version, model_id, ${utc('classified_at')} AS classified_at,
      important_lock, urgent_lock, stale
    FROM classifications WHERE owner_id=$1 AND task_id=$2 FOR UPDATE`, [owner, taskId]);
  if (!rows[0]) throw missing();
  return rows[0];
}

async function readInputs(client: Client, owner: string, taskId: string): Promise<Inputs> {
  await client.query(
    'INSERT INTO classification_inputs(task_id, owner_id) VALUES ($1, $2) ON CONFLICT (task_id) DO NOTHING', [taskId, owner]);
  const { rows } = await client.query<Inputs>(`
    SELECT ARRAY(SELECT ${utc('x')} FROM unnest(consequence_times) x ORDER BY x) AS consequence_times,
      timing_questions, duration_questions, evidence_outdated, open_questions,
      no_deadline, no_time_sensitive_consequence, stated_important, stated_urgent,
      ${utc('answered_consequence_at')} AS answered_consequence_at, ignore_text_deadline, ignore_text_consequence,
      ${utc('refresh_due_at')} AS refresh_due_at
    FROM classification_inputs WHERE owner_id=$1 AND task_id=$2 FOR UPDATE`, [owner, taskId]);
  if (!rows[0]) throw missing();
  return rows[0];
}

async function load(client: Client, owner: string, taskId: string): Promise<Loaded> {
  const task = await readTaskForClassification(client, owner, taskId);
  if (!task) throw missing();
  const profile = await readProfileContext(client, owner);
  // Older imports can predate the classification row (same rule as GET /tasks/:id).
  await client.query(
    'INSERT INTO classifications(task_id, owner_id, context_version) VALUES ($1, $2, $3) ON CONFLICT (task_id) DO NOTHING',
    [taskId, owner, profile.context_version]);
  return { owner, task, profile, row: await readRow(client, owner, taskId), inputs: await readInputs(client, owner, taskId) };
}

/** Lock the profile, then the task, and check the client's expected task version. */
async function lockTask(client: Client, owner: string, taskId: string, expectedVersion: number) {
  await lockProfile(client, owner);
  const { rows } = await client.query<{ version: string }>(
    'SELECT version::text AS version FROM tasks WHERE owner_id=$1 AND id=$2 FOR UPDATE', [owner, taskId]);
  if (!rows[0]) throw missing();
  checkVersion(rows[0].version, expectedVersion);
}

/** DC-002 Classification exactly as GET /tasks/:id returns it. */
async function contractClassification(client: Client, owner: string, taskId: string) {
  const { rows } = await client.query(
    "SELECT to_jsonb(c)-'owner_id' AS value FROM classifications c WHERE owner_id=$1 AND task_id=$2", [owner, taskId]);
  return rows[0].value;
}

async function contractTask(client: Client, owner: string, taskId: string) {
  const { rows } = await client.query(`
    SELECT to_jsonb(item) AS value FROM (
      SELECT t.*, COALESCE(c.state,'manual_required') AS classification_status
      FROM tasks t LEFT JOIN classifications c ON c.owner_id=t.owner_id AND c.task_id=t.id
      WHERE t.owner_id=$1 AND t.id=$2) item`, [owner, taskId]);
  return rows[0].value;
}

// ---------------------------------------------------------------------------
// Evaluating (pure apart from reading availability inside the same transaction)
// ---------------------------------------------------------------------------

/**
 * Has the deterministic policy produced this classification before? Only then
 * may it re-evaluate it. A task the user prioritises by hand (Free plan, no
 * provider extraction) stays manual: no automatic classification is invented.
 */
const policyManaged = (row: Classification) =>
  row.policy_version !== null && (row.state === 'classified' || row.state === 'needs_clarification');

const label = (quadrant: Quadrant | null, state: Classification['state']) =>
  quadrant ? `${quadrant} ${QUADRANT_LABEL[quadrant]}` : state === 'needs_clarification' ? 'Needs clarification' : state;

interface Evaluation { next: Classification; inputs: Partial<Inputs>; policy: PolicyResult | null }

async function evaluate(client: Client, loaded: Loaded, now: Date, cause: ChangeCause, config: PolicyConfig): Promise<Evaluation> {
  const { task, profile, row, inputs } = loaded;
  const locks = { important_lock: row.important_lock, important: row.important, urgent_lock: row.urgent_lock, urgent: row.urgent };
  if (!policyManaged(row)) return manualEvaluation(loaded, now);
  if (inputs.evidence_outdated) return outdatedEvaluation(loaded, now);

  const { evidence, consequence_times, timing_questions } = applyAnswerOverrides(
    row.evidence,
    { consequence_times: inputs.consequence_times, timing_questions: inputs.timing_questions },
    {
      consequence_at: inputs.answered_consequence_at,
      ignore_text_deadline: inputs.ignore_text_deadline,
      ignore_text_consequence: inputs.ignore_text_consequence,
    });

  const nowIso = isoSeconds(now);
  const horizon = [task.due_at, evidence?.deadline_candidate ?? null, ...consequence_times]
    .filter((t): t is string => t !== null && Date.parse(t) > now.getTime())
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const availability = horizon ? await readAvailabilitySnapshot(client, loaded.owner, nowIso, horizon) : null;
  const reserved = horizon ? await readReservedBlocks(client, loaded.owner, nowIso, horizon) : [];

  const input: PolicyInput = {
    task: { id: task.id, owner_id: task.owner_id, version: task.version, due_at: task.due_at, duration_minutes: task.duration_minutes, goal_id: task.goal_id },
    evidence,
    active_goal_ids: profile.goals.filter((g) => g.active).map((g) => g.id),
    locks,
    confirmations: {
      no_deadline: inputs.no_deadline, no_time_sensitive_consequence: inputs.no_time_sensitive_consequence,
      important: inputs.stated_important, urgent: inputs.stated_urgent,
    },
    availability, reserved_blocks: reserved, consequence_times, timing_questions,
    duration_questions: inputs.duration_questions, now, timezone: profile.timezone, config,
  };
  const policy = classify(input);

  const outcomeChanged = policy.quadrant !== row.quadrant || policy.state !== row.state ||
    policy.important !== row.important || policy.urgent !== row.urgent;
  const automatic = cause === 'access_refresh' || cause === 'scheduled_refresh';
  // A visible record of an automatic change, in the explanation the user already sees.
  const announce = automatic && outcomeChanged;
  const explanation = (announce
    ? `Updated automatically: ${label(row.quadrant, row.state)} → ${label(policy.quadrant, policy.state)}. ${policy.explanation}`
    : policy.explanation).slice(0, MAX_EXPLANATION);
  const bothLocked = locks.important_lock && locks.important !== null && locks.urgent_lock && locks.urgent !== null;

  const next: Classification = {
    task_id: task.id,
    important: policy.important,
    urgent: policy.urgent,
    quadrant: policy.quadrant,
    state: policy.state,
    source: bothLocked ? 'manual' : 'evidence_policy',
    explanation,
    reason_codes: announce ? [...policy.reason_codes, 'lifecycle.updated_automatically'] : policy.reason_codes,
    evidence_refs: policy.evidence_refs,
    policy_version: policy.policy_version,
    context_version: profile.context_version,
    model_id: row.model_id,
    // Keep the original time while the outcome is unchanged; a refresh is not a new classification.
    classified_at: policy.state === 'classified' ? (!outcomeChanged && row.classified_at ? row.classified_at : nowIso) : null,
    important_lock: row.important_lock,
    urgent_lock: row.urgent_lock,
    stale: false,
    evidence: row.evidence,
  };
  return {
    next,
    policy,
    inputs: {
      open_questions: policy.questions,
      refresh_due_at: task.status === 'open' ? nextRefreshAt(input, policy) : null,
    },
  };
}

/** A hand-prioritised task: the user's values only, never an automatic result. */
function manualEvaluation(loaded: Loaded, now: Date): Evaluation {
  const { task, profile, row } = loaded;
  const important = row.important_lock ? row.important : null;
  const urgent = row.urgent_lock ? row.urgent : null;
  const quadrant = mapQuadrant(important, urgent);
  const say = (v: boolean | null, yes: string, no: string) => (v === null ? null : v ? yes : no);
  const parts = [say(important, 'important', 'not important'), say(urgent, 'urgent', 'not urgent')].filter(Boolean).join(' and ');
  let state: Classification['state'];
  let source: Classification['source'];
  if (quadrant) { state = 'classified'; source = 'manual'; }
  else if (row.state === 'failed' || row.state === 'pending') { state = row.state; source = row.source; }
  else { state = 'manual_required'; source = null; }
  const explanation = quadrant
    ? `${quadrant} ${QUADRANT_LABEL[quadrant]}. You set this task as ${parts}.`
    : parts
      ? `You set this task as ${parts}. Set the other dimension to place it in the matrix.`
      : state === 'manual_required' ? '' : row.explanation;
  return {
    policy: null,
    inputs: { open_questions: [], refresh_due_at: null },
    next: {
      ...row,
      task_id: task.id,
      important, urgent, quadrant, state, source, explanation,
      reason_codes: quadrant ? [`quadrant.${quadrant}`, 'state.manual'] : state === 'manual_required' ? [] : row.reason_codes,
      evidence_refs: [
        ...(important !== null ? ['classification.important_lock'] : []),
        ...(urgent !== null ? ['classification.urgent_lock'] : []),
      ],
      policy_version: state === 'manual_required' ? null : row.policy_version,
      context_version: profile.context_version,
      classified_at: quadrant ? (row.quadrant === quadrant && row.classified_at ? row.classified_at : isoSeconds(now)) : null,
      stale: false,
    },
  };
}

/**
 * The task's text changed after its evidence was extracted (review PR #16):
 * the stored evidence describes the OLD text, so the policy must not run on it
 * and the result must not look current. The user's locks still apply at once.
 * The classification stays `stale` until DC-010 extracts the new text, unless
 * both dimensions are locked: then nothing depends on the evidence.
 */
function outdatedEvaluation(loaded: Loaded, now: Date): Evaluation {
  const { profile, row } = loaded;
  const bothLocked = row.important_lock && row.important !== null && row.urgent_lock && row.urgent !== null;
  const quadrant = mapQuadrant(row.important, row.urgent);
  const say = (v: boolean | null, yes: string, no: string) => (v === null ? null : v ? yes : no);
  const locked = [
    row.important_lock ? say(row.important, 'important', 'not important') : null,
    row.urgent_lock ? say(row.urgent, 'urgent', 'not urgent') : null,
  ].filter(Boolean).join(' and ');
  const state: Classification['state'] = quadrant ? 'classified' : 'needs_clarification';
  const explanation = bothLocked
    ? `${quadrant} ${QUADRANT_LABEL[quadrant!]}. You set this task as ${locked} and locked those choices.`
    : `${locked ? `You set this task as ${locked}. ` : ''}The task's text changed, so the rest of its priority will be updated when it is classified again.`;
  return {
    policy: null,
    inputs: { open_questions: [], refresh_due_at: null },
    next: {
      ...row,
      quadrant,
      state,
      source: bothLocked ? 'manual' : row.source,
      explanation,
      reason_codes: bothLocked
        ? [`quadrant.${quadrant}`, 'state.manual']
        : [...(quadrant ? [`quadrant.${quadrant}`] : ['state.needs_clarification']), 'lifecycle.awaiting_reclassification'],
      evidence_refs: [
        ...(row.important_lock ? ['classification.important_lock'] : []),
        ...(row.urgent_lock ? ['classification.urgent_lock'] : []),
      ],
      context_version: profile.context_version,
      classified_at: quadrant ? (row.quadrant === quadrant && row.classified_at ? row.classified_at : isoSeconds(now)) : null,
      // Current only when the result no longer depends on the outdated evidence.
      stale: !bothLocked,
    },
  };
}

async function persist(client: Client, loaded: Loaded, evaluation: Evaluation, cause: ChangeCause) {
  const { owner, row } = loaded;
  const c = evaluation.next;
  await client.query(`
    UPDATE classifications SET important=$3, urgent=$4, quadrant=$5, state=$6, source=$7, explanation=$8,
      reason_codes=$9::text[], evidence_refs=$10::jsonb, evidence=$11::jsonb, policy_version=$12, context_version=$13,
      model_id=$14, classified_at=$15::timestamptz, important_lock=$16, urgent_lock=$17, stale=$18
    WHERE owner_id=$1 AND task_id=$2`, [
    owner, c.task_id, c.important, c.urgent, c.quadrant, c.state, c.source, c.explanation, c.reason_codes,
    JSON.stringify(c.evidence_refs), c.evidence === null ? null : JSON.stringify(c.evidence), c.policy_version,
    c.context_version, c.model_id, c.classified_at, c.important_lock, c.urgent_lock, c.stale,
  ]);
  await writeInputs(client, owner, c.task_id, { ...loaded.inputs, ...evaluation.inputs });

  const changed = row.important !== c.important || row.urgent !== c.urgent || row.quadrant !== c.quadrant ||
    row.state !== c.state || row.important_lock !== c.important_lock || row.urgent_lock !== c.urgent_lock;
  if (changed) {
    const snapshot = (x: Classification) => ({
      important: x.important, urgent: x.urgent, quadrant: x.quadrant, state: x.state, source: x.source,
      important_lock: x.important_lock, urgent_lock: x.urgent_lock, reason_codes: x.reason_codes,
    });
    await recordClassificationChange(client, owner, c.task_id, snapshot(row), snapshot(c), cause);
  }
  return changed;
}

async function writeInputs(client: Client, owner: string, taskId: string, i: Inputs) {
  await client.query(`
    UPDATE classification_inputs SET consequence_times=$3::timestamptz[], timing_questions=$4::jsonb,
      duration_questions=$5::jsonb, evidence_outdated=$6, open_questions=$7::jsonb, no_deadline=$8,
      no_time_sensitive_consequence=$9, stated_important=$10, stated_urgent=$11, answered_consequence_at=$12::timestamptz,
      ignore_text_deadline=$13, ignore_text_consequence=$14, refresh_due_at=$15::timestamptz, updated_at=now()
    WHERE owner_id=$1 AND task_id=$2`, [
    owner, taskId, i.consequence_times, JSON.stringify(i.timing_questions), JSON.stringify(i.duration_questions),
    i.evidence_outdated, JSON.stringify(i.open_questions), i.no_deadline, i.no_time_sensitive_consequence,
    i.stated_important, i.stated_urgent, i.answered_consequence_at, i.ignore_text_deadline, i.ignore_text_consequence,
    i.refresh_due_at,
  ]);
}

// ---------------------------------------------------------------------------
// PATCH /tasks/:id/priority
// ---------------------------------------------------------------------------

export interface PriorityPatch {
  expected_version: number;
  important?: boolean;
  urgent?: boolean;
  important_lock?: boolean;
  urgent_lock?: boolean;
  quadrant?: Quadrant;
}

const QUADRANT_VALUES: Record<Quadrant, { important: boolean; urgent: boolean }> = {
  Q1: { important: true, urgent: true }, Q2: { important: true, urgent: false },
  Q3: { important: false, urgent: true }, Q4: { important: false, urgent: false },
};

/**
 * Independent dimension locks:
 *  - a value (`important`, `urgent`, or both via `quadrant`) sets and LOCKS that dimension;
 *  - `<dimension>_lock: true` without a value locks the current value;
 *  - `<dimension>_lock: false` without a value returns the dimension to automatic
 *    (the policy decides it again; on a hand-prioritised task the value is cleared);
 *  - a value together with `<dimension>_lock: false` is contradictory -> 422.
 * The task version is incremented: this is a user decision that any in-flight
 * provider result (DC-010) must not overwrite.
 */
export async function applyPriority(client: Client, owner: string, taskId: string, patch: PriorityPatch, now: Date, config = DEFAULT_POLICY_CONFIG) {
  await lockTask(client, owner, taskId, patch.expected_version);
  const loaded = await load(client, owner, taskId);
  const row = { ...loaded.row };
  const fromQuadrant = patch.quadrant ? QUADRANT_VALUES[patch.quadrant] : undefined;

  for (const dimension of ['important', 'urgent'] as const) {
    const value = patch[dimension] ?? fromQuadrant?.[dimension];
    const lock = patch[`${dimension}_lock`];
    if (value !== undefined) {
      if (lock === false) throw validation(`Setting ${dimension} locks it; it cannot be combined with "${dimension}_lock": false.`);
      row[dimension] = value;
      row[`${dimension}_lock`] = true;
    } else if (lock === true) {
      if (row[dimension] === null) throw validation(`There is no ${dimension} value to lock yet; set it instead.`);
      row[`${dimension}_lock`] = true;
    } else if (lock === false) {
      row[`${dimension}_lock`] = false; // return to automatic
    }
  }
  const unchanged = row.important === loaded.row.important && row.urgent === loaded.row.urgent &&
    row.important_lock === loaded.row.important_lock && row.urgent_lock === loaded.row.urgent_lock;
  if (unchanged) throw validation('The priority already has these values.');

  await client.query('UPDATE tasks SET version=version+1, updated_at=now() WHERE owner_id=$1 AND id=$2', [owner, taskId]);
  const evaluation = await evaluate(client, { ...loaded, row }, now, 'user_priority', config);
  // Compare against the row as stored, so the history shows the user's change.
  await persist(client, loaded, evaluation, 'user_priority');
  return contractClassification(client, owner, taskId);
}

// ---------------------------------------------------------------------------
// POST /tasks/:id/clarify
// ---------------------------------------------------------------------------

export interface ClarifyRequest { expected_version: number; answers: { question_id: string; answer: string }[] }

const DEADLINE_QUESTION = /^evidence\.(?:ambiguous_date|unclear_deadline|conflicting_deadlines)\.\d+$/;

/**
 * Answers turn into task fields (deadline, duration, goal) or stored answers;
 * then the policy re-evaluates. Only questions that are open now can be
 * answered, each at most once per request. The task version is incremented.
 */
export async function applyClarification(client: Client, owner: string, taskId: string, body: ClarifyRequest, now: Date, config = DEFAULT_POLICY_CONFIG) {
  await lockTask(client, owner, taskId, body.expected_version);
  const loaded = await load(client, owner, taskId);
  // The open questions were about the text before the last edit (review PR #16).
  if (loaded.inputs.evidence_outdated) {
    throw new DomainError(409, 'VERSION_CONFLICT', "The task's text changed, so its questions are out of date. They will be updated when the task is classified again.");
  }
  const open = new Map(loaded.inputs.open_questions.map((q) => [q.id, q]));
  if (open.size === 0) throw validation('This task has no open questions.');
  const ids = body.answers.map((a) => a.question_id);
  if (new Set(ids).size !== ids.length) throw validation('Each question can be answered only once per request.');

  const profile = await readProfileGoals(client, owner);
  const effects: AnswerEffect[] = [];
  for (const { question_id, answer } of body.answers) {
    if (!open.has(question_id)) throw validation(`Question "${question_id}" is not open for this task.`);
    const result = interpretAnswer(question_id, answer, { timezone: loaded.profile.timezone, goals: profile });
    if (!result.ok) throw validation(`${question_id}: ${result.message}`);
    effects.push(result.effect);
  }

  const fields: { due_at?: string; duration_minutes?: number; goal_id?: string } = {};
  const inputs = { ...loaded.inputs };
  for (const [index, effect] of effects.entries()) {
    const questionId = ids[index]!;
    switch (effect.kind) {
      case 'set_goal': fields.goal_id = effect.goal_id; break;
      case 'no_goal': break;
      case 'state_importance': inputs.stated_important = effect.value; break;
      case 'set_deadline':
        fields.due_at = effect.due_at;
        inputs.ignore_text_deadline = true; // the user's date replaces the text's
        break;
      case 'no_deadline':
        // "No deadline": nothing time-sensitive either (Section 4.4 rule 5).
        inputs.no_deadline = true;
        inputs.no_time_sensitive_consequence = true;
        inputs.ignore_text_deadline = true;
        break;
      case 'not_a_deadline':
        inputs.timing_questions = inputs.timing_questions.filter((q) => q.id !== questionId);
        if (!inputs.timing_questions.some((q) => DEADLINE_QUESTION.test(q.id))) inputs.ignore_text_deadline = true;
        break;
      case 'set_consequence_time': inputs.answered_consequence_at = effect.at; inputs.ignore_text_consequence = false; break;
      case 'no_time_sensitive_consequence':
        inputs.no_time_sensitive_consequence = true;
        inputs.ignore_text_consequence = true;
        inputs.answered_consequence_at = null;
        break;
      case 'set_duration':
        fields.duration_minutes = effect.minutes;
        inputs.duration_questions = [];
        break;
      case 'state_urgency': inputs.stated_urgent = effect.value; break;
    }
  }

  await client.query(`
    UPDATE tasks SET due_at=COALESCE($3::timestamptz, due_at), duration_minutes=COALESCE($4::integer, duration_minutes),
      goal_id=COALESCE($5::uuid, goal_id), version=version+1, updated_at=now()
    WHERE owner_id=$1 AND id=$2`, [owner, taskId, fields.due_at ?? null, fields.duration_minutes ?? null, fields.goal_id ?? null]);

  const task = await readTaskForClassification(client, owner, taskId);
  if (!task) throw missing();
  const updated: Loaded = { ...loaded, task, inputs };
  await persist(client, updated, await evaluate(client, updated, now, 'clarification', config), 'clarification');
  return { task: await contractTask(client, owner, taskId), classification: await contractClassification(client, owner, taskId) };
}

async function readProfileGoals(client: Client, owner: string) {
  const { rows } = await client.query<{ id: string; title: string; active: boolean }>(
    'SELECT id, title, active FROM profile_goals WHERE owner_id=$1 ORDER BY id', [owner]);
  return rows;
}

// ---------------------------------------------------------------------------
// Context invalidation and refresh
// ---------------------------------------------------------------------------

const TEXT_FIELDS = ['title', 'notes', 'consequence'];
const STRUCTURED_FIELDS = ['due_at', 'duration_minutes', 'goal_id', 'status'];

/**
 * Called by PATCH /tasks/:id inside its transaction, after the task row was
 * updated (profile and task already locked). A changed deadline, duration,
 * goal or status is re-evaluated immediately with the same evidence; locks
 * survive. A changed title/notes/consequence makes the stored evidence
 * outdated: the classification stays `stale` until a new extraction (DC-010).
 */
export async function afterTaskEdit(client: Client, owner: string, taskId: string, changed: readonly string[], now: Date, config = DEFAULT_POLICY_CONFIG) {
  const textChanged = changed.some((field) => TEXT_FIELDS.includes(field));
  const fieldChanged = changed.some((field) => STRUCTURED_FIELDS.includes(field));
  if (!textChanged && !fieldChanged) return;
  const loaded = await load(client, owner, taskId);
  if (textChanged) {
    await client.query(`UPDATE classifications SET stale=true
      WHERE owner_id=$1 AND task_id=$2 AND state IN ('classified','needs_clarification')`, [owner, taskId]);
    await client.query(`UPDATE classification_inputs SET evidence_outdated=true, open_questions='[]'::jsonb, refresh_due_at=NULL, updated_at=now()
      WHERE owner_id=$1 AND task_id=$2`, [owner, taskId]);
    return;
  }
  if (loaded.inputs.evidence_outdated || !policyManaged(loaded.row)) return;
  if (loaded.task.status !== 'open') {
    await client.query('UPDATE classification_inputs SET refresh_due_at=NULL, updated_at=now() WHERE owner_id=$1 AND task_id=$2', [owner, taskId]);
    return;
  }
  await persist(client, loaded, await evaluate(client, loaded, now, 'task_edit', config), 'task_edit');
}

export type RefreshOutcome = 'changed' | 'unchanged' | 'skipped';

/**
 * Re-evaluate when due: the classification is stale, the profile context
 * changed since it was computed, or time has reached `refresh_due_at`.
 * Open, policy-managed tasks with current evidence only. The caller holds the
 * profile lock; this locks the task.
 */
export async function refreshIfDue(client: Client, owner: string, taskId: string, now: Date, cause: 'access_refresh' | 'scheduled_refresh', config = DEFAULT_POLICY_CONFIG): Promise<RefreshOutcome> {
  const { rows } = await client.query<{ due: boolean }>(`
    SELECT (c.stale OR c.context_version < p.context_version OR i.refresh_due_at <= $3::timestamptz) AS due
    FROM tasks t
    JOIN classifications c ON c.owner_id=t.owner_id AND c.task_id=t.id
    JOIN user_profiles p ON p.owner_id=t.owner_id
    LEFT JOIN classification_inputs i ON i.owner_id=t.owner_id AND i.task_id=t.id
    WHERE t.owner_id=$1 AND t.id=$2 AND t.status='open' AND c.policy_version IS NOT NULL
      AND c.state IN ('classified','needs_clarification') AND NOT COALESCE(i.evidence_outdated, false)
    FOR UPDATE OF t`, [owner, taskId, isoSeconds(now)]);
  if (!rows[0]?.due) return 'skipped';
  const loaded = await load(client, owner, taskId);
  return (await persist(client, loaded, await evaluate(client, loaded, now, cause, config), cause)) ? 'changed' : 'unchanged';
}

const DUE_CONDITION = `c.policy_version IS NOT NULL AND c.state IN ('classified','needs_clarification')
      AND NOT COALESCE(i.evidence_outdated, false)
      AND (c.stale OR c.context_version < p.context_version OR i.refresh_due_at <= $1::timestamptz)`;
const DUE_FROM = `classifications c
    JOIN tasks t ON t.owner_id=c.owner_id AND t.id=c.task_id AND t.status='open'
    JOIN user_profiles p ON p.owner_id=c.owner_id
    LEFT JOIN classification_inputs i ON i.owner_id=c.owner_id AND i.task_id=c.task_id`;

/**
 * Page access (GET /tasks): refresh this owner's due classifications before
 * the list is read, so filters by quadrant and the matrix show current
 * results. A cheap unlocked check first; locks (profile first) only when
 * something is due. Bounded per request; the daily job handles any rest.
 */
export async function refreshDueForOwner(client: Client, owner: string, now: Date, limit = 100, config = DEFAULT_POLICY_CONFIG) {
  const find = () => client.query<{ task_id: string }>(
    `SELECT c.task_id FROM ${DUE_FROM} WHERE c.owner_id=$2 AND ${DUE_CONDITION} ORDER BY c.task_id LIMIT $3`,
    [isoSeconds(now), owner, limit]);
  if ((await find()).rows.length === 0) return 0;
  await lockProfile(client, owner);
  let changed = 0;
  for (const { task_id } of (await find()).rows) {
    if (await refreshIfDue(client, owner, task_id, now, 'access_refresh', config) === 'changed') changed += 1;
  }
  return changed;
}

/**
 * Daily maintenance (Blueprint 4.5): re-evaluate every due classification.
 * Each task is refreshed in its own short transaction with the normal lock
 * order, so a user's concurrent edit or priority change is serialized with it,
 * never overwritten. Provider-free; returns counts for the job log.
 */
export async function refreshDueClassifications(db: DatabaseDependency, now: Date, limit = 500, config = DEFAULT_POLICY_CONFIG) {
  if (!db.transaction) throw new Error('Data service is unavailable.');
  const due = await db.transaction(async (client) => (await client.query<{ owner_id: string; task_id: string }>(
    `SELECT c.owner_id, c.task_id FROM ${DUE_FROM} WHERE ${DUE_CONDITION} ORDER BY c.owner_id, c.task_id LIMIT $2`,
    [isoSeconds(now), limit])).rows);
  const counts = { examined: due.length, changed: 0, unchanged: 0, skipped: 0 };
  for (const { owner_id, task_id } of due) {
    const outcome = await db.transaction(async (client) => {
      await lockProfile(client, owner_id);
      return refreshIfDue(client, owner_id, task_id, now, 'scheduled_refresh', config);
    });
    counts[outcome] += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Routes (DC-002 operations clarifyTask, patchPriority)
// ---------------------------------------------------------------------------

export function registerClassificationLifecycle(app: FastifyInstance, db: DatabaseDependency, clock: () => Date = () => new Date()) {
  route(app, db, 'POST', '/tasks/:id/clarify', 'clarifyTask', 200, (client, owner, request) =>
    applyClarification(client, owner, (request.params as { id: string }).id, request.body as ClarifyRequest, clock()));
  route(app, db, 'PATCH', '/tasks/:id/priority', 'patchPriority', 200, (client, owner, request) =>
    applyPriority(client, owner, (request.params as { id: string }).id, request.body as PriorityPatch, clock()));
}
