/**
 * DC-010 classification service.
 *
 *   task + owned context (DC-007/008) -> evidence (DC-009) -> availability (DC-014)
 *   -> deterministic policy (packages/domain/classification, Blueprint Section 4)
 *   -> DC-002 Classification persisted with evidence, reason codes and explanation.
 *
 * All collaborators are injected ports, so the service has no hidden I/O:
 *  - availability uses the interface agreed with B on 2026-12-07
 *    (getAvailabilitySnapshot(ownerId, fromUtc, toUtc)); mock until DC-014 merges;
 *  - reserved blocks come from saved schedule blocks only (never proposals).
 *
 * Failure handling (Blueprint 4.2): provider refusal/timeout/invalid output
 * becomes state "failed" with no quadrant, never a default Q4.
 *
 * DC-009's open questions are routed INTO the policy, never appended after it:
 *  - timing questions (ambiguous date, unclear or conflicting deadline) keep
 *    urgency pending, because the answer could change it;
 *  - duration questions keep urgency pending only when the capacity rule
 *    relied on a duration read from the text;
 *  - everything else (model suggestions, duration questions that did not
 *    matter) is returned as `follow_up_questions`, which never affect the
 *    stored classification. A classified result never asks a question.
 * When the consequence happens is resolved separately from the deadline, by
 * `consequenceTiming`: only dates in the consequence's own clause count
 * ("late fee tomorrow"), found in the text itself, so a missing provider date
 * mention cannot hide them, and a nearby date about something else ("the office
 * closes tomorrow, ... a late fee") is never tied to the consequence.
 */
import {
  classify, DEFAULT_POLICY_CONFIG, nextRefreshAt,
  type AvailabilitySnapshot, type ClarificationQuestion, type Confirmations, type Locks, type OpenQuestion,
  type PolicyConfig, type PolicyInput, type PolicyResult, type Quadrant, type ReservedBlock,
} from "@plan-pal/domain/classification";
import { contextFromProfile, taskFromContract, type ContractUserProfile } from "./contract.js";
import { consequenceTiming } from "./consequence-timing.js";
import type { AdapterResult, ClarifyingQuestion, ClassifyInput, ContractEvidence } from "./types.js";

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

/** DC-002 Task subset the classifier needs. */
export interface ServiceTask {
  id: string;
  owner_id: string;
  version: number;
  title: string;
  notes: string;
  consequence: string | null;
  duration_minutes: number | null;
  due_at: string | null;
  goal_id: string | null;
  status: "open" | "completed";
}

/** Locks and clarification confirmations already stored for the task (DC-011 maintains them). */
export interface StoredClassificationState {
  locks: Locks;
  confirmations: Confirmations;
  /** DC-011 answers that override what was read from the text (absent: none). */
  answers?: AnswerOverrides;
}

/**
 * DC-011: clarification answers that replace what DC-009 read from the text.
 * They apply while the text is unchanged; editing the title, notes or
 * consequence resets them, because the new text may say something else.
 */
export interface AnswerOverrides {
  /** "When does the consequence happen?" was answered with this instant. */
  consequence_at: string | null;
  /** The user gave the deadline (or said there is none): the text's date is not used. */
  ignore_text_deadline: boolean;
  /** The user said the consequence is not time-sensitive. */
  ignore_text_consequence: boolean;
}

/**
 * Inputs a later deterministic refresh needs (DC-011 `classification_inputs`),
 * saved with each provider-backed classification so a refresh needs no new call.
 */
export interface PolicyInputsRecord {
  consequence_times: string[];
  timing_questions: OpenQuestion[];
  duration_questions: OpenQuestion[];
  /** The questions currently blocking the classification; only these can be answered. */
  open_questions: ServiceQuestion[];
  /** Earliest time the result can change only because time passes (null: never). */
  refresh_due_at: string | null;
}

const DEADLINE_QUESTION = /^evidence\.(?:ambiguous_date|unclear_deadline|conflicting_deadlines)\.\d+$/;
const CONSEQUENCE_QUESTION = /^evidence\.consequence_date\.\d+$/;

/** Apply the user's answers on top of what was extracted from the text. Pure. */
export function applyAnswerOverrides(
  evidence: ContractEvidence | null,
  extracted: { consequence_times: string[]; timing_questions: OpenQuestion[] },
  answers: AnswerOverrides | undefined,
): { evidence: ContractEvidence | null; consequence_times: string[]; timing_questions: OpenQuestion[] } {
  if (!answers) return { evidence, ...extracted };
  let next = evidence;
  let consequence_times = extracted.consequence_times;
  let timing_questions = extracted.timing_questions;
  if (answers.ignore_text_deadline) {
    if (next) next = { ...next, deadline_candidate: null };
    timing_questions = timing_questions.filter((q) => !DEADLINE_QUESTION.test(q.id));
  }
  if (answers.ignore_text_consequence) {
    if (next) next = { ...next, time_sensitive_consequence: { value: null, evidence: null } };
    consequence_times = [];
    timing_questions = timing_questions.filter((q) => !CONSEQUENCE_QUESTION.test(q.id));
  } else if (answers.consequence_at) {
    consequence_times = [answers.consequence_at];
    timing_questions = timing_questions.filter((q) => !CONSEQUENCE_QUESTION.test(q.id));
  }
  return { evidence: next, consequence_times, timing_questions };
}

/** DC-002 `#/$defs/Classification`. */
export interface Classification {
  task_id: string;
  important: boolean | null;
  urgent: boolean | null;
  quadrant: Quadrant | null;
  state: "manual_required" | "pending" | "classified" | "needs_clarification" | "failed";
  source: "manual" | "evidence_policy" | null;
  explanation: string;
  reason_codes: string[];
  evidence_refs: string[];
  policy_version: string | null;
  context_version: number;
  model_id: string | null;
  classified_at: string | null;
  important_lock: boolean;
  urgent_lock: boolean;
  stale: boolean;
  evidence: ContractEvidence | null;
}

export interface ServiceQuestion {
  id: string;
  /** "importance" | "urgency" from the policy, "evidence" for DC-009 date/duration questions. */
  dimension: ClarificationQuestion["dimension"] | "evidence";
  question: string;
}

export interface ClassificationServiceDeps {
  loadTask(ownerId: string, taskId: string): Promise<ServiceTask | null>;
  loadProfile(ownerId: string): Promise<ContractUserProfile>;
  loadClassificationState(ownerId: string, taskId: string): Promise<StoredClassificationState | null>;
  extractEvidence(input: ClassifyInput): Promise<AdapterResult>;
  getAvailabilitySnapshot(ownerId: string, fromUtc: string, toUtc: string): Promise<AvailabilitySnapshot>;
  getReservedBlocks(ownerId: string, fromUtc: string, toUtc: string): Promise<ReservedBlock[]>;
  /**
   * Persist current classification + history entry atomically, ONLY if nothing
   * the result was computed from has changed since it was read: the task is
   * still at `expectedTaskVersion`, the context version and the user's locks
   * (flags AND locked values) are unchanged, and, when capacity was used, the
   * availability is still at `expectedAvailabilityVersion`. Otherwise "stale":
   * a stale result never overwrites newer state.
   */
  saveClassification(
    ownerId: string, classification: Classification, expectedTaskVersion: number, expectedAvailabilityVersion: number | null,
    inputs?: PolicyInputsRecord,
  ): Promise<"saved" | "stale">;
  now(): Date;
  config?: PolicyConfig;
}

export type ClassifyTaskResult =
  | { outcome: "not_found" }
  | { outcome: "stale"; classification: Classification }
  | {
      outcome: "classified" | "needs_clarification" | "failed";
      classification: Classification;
      /** Blocking questions: only when the result is not classified. */
      questions: ServiceQuestion[];
      /** Non-blocking DC-009 questions; they cannot change the stored classification. */
      follow_up_questions: ServiceQuestion[];
      /** Present when the policy ran. */
      policy: PolicyResult | null;
    };

/** A lock only counts when it carries a value (DC-011 sets both together). */
const lockedValue = (lock: boolean, value: boolean | null) => (lock ? value : null);

const NO_STATE: StoredClassificationState = {
  locks: { important_lock: false, important: null, urgent_lock: false, urgent: null },
  confirmations: { no_deadline: false, no_time_sensitive_consequence: false },
};

/** UTC instant without milliseconds (DC-002 UTCInstant pattern). */
const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

const TIMING_QUESTION_KINDS: readonly ClarifyingQuestion["kind"][] = ["ambiguous_date", "unclear_deadline", "conflicting_deadlines"];

const asQuestion = (q: ClarifyingQuestion, i: number) => ({ id: `evidence.${q.kind}.${i}`, question: q.text });

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export async function classifyTask(deps: ClassificationServiceDeps, ownerId: string, taskId: string): Promise<ClassifyTaskResult> {
  const config = deps.config ?? DEFAULT_POLICY_CONFIG;
  const now = deps.now();

  const task = await deps.loadTask(ownerId, taskId);
  if (!task || task.owner_id !== ownerId) return { outcome: "not_found" };

  const profile = await deps.loadProfile(ownerId);
  const context = contextFromProfile(profile);
  const state = (await deps.loadClassificationState(ownerId, taskId)) ?? NO_STATE;

  const base = {
    task_id: task.id,
    context_version: profile.context_version,
    important_lock: state.locks.important_lock,
    urgent_lock: state.locks.urgent_lock,
    stale: false,
  };

  const policyTask = {
    id: task.id, owner_id: task.owner_id, version: task.version,
    due_at: task.due_at, duration_minutes: task.duration_minutes, goal_id: task.goal_id,
  };
  const activeGoalIds = profile.goals.filter((g) => g.active).map((g) => g.id);

  // --- Both dimensions locked by the user: no AI call is needed (or made) ----------
  if (lockedValue(state.locks.important_lock, state.locks.important) !== null &&
      lockedValue(state.locks.urgent_lock, state.locks.urgent) !== null) {
    const policy = classify({
      task: policyTask, evidence: null, active_goal_ids: activeGoalIds, locks: state.locks,
      confirmations: state.confirmations, availability: null, reserved_blocks: [],
      consequence_times: [], timing_questions: [], duration_questions: [], now, timezone: profile.timezone, config,
    });
    const manual: Classification = {
      ...base,
      important: policy.important,
      urgent: policy.urgent,
      quadrant: policy.quadrant,
      state: policy.state,
      source: "manual",
      explanation: policy.explanation,
      reason_codes: policy.reason_codes,
      evidence_refs: policy.evidence_refs,
      policy_version: policy.policy_version,
      model_id: null,
      classified_at: policy.state === "classified" ? isoSeconds(now) : null,
      evidence: null,
    };
    const saved = await deps.saveClassification(ownerId, manual, task.version, null, {
      consequence_times: [], timing_questions: [], duration_questions: [], open_questions: policy.questions, refresh_due_at: null,
    });
    if (saved === "stale") return { outcome: "stale", classification: manual };
    return { outcome: policy.state, classification: manual, questions: policy.questions, follow_up_questions: [], policy };
  }

  // --- DC-009 evidence ---------------------------------------------------------
  const extracted = await deps.extractEvidence({ task: taskFromContract(task), context, now });

  if (!("evidence" in extracted)) {
    // A failed provider call never erases a value the user locked.
    const failed: Classification = {
      ...base,
      important: lockedValue(state.locks.important_lock, state.locks.important),
      urgent: lockedValue(state.locks.urgent_lock, state.locks.urgent),
      quadrant: null,
      state: "failed",
      source: "evidence_policy",
      explanation: `Automatic classification could not be completed (${extracted.status}). Your task is saved; try again or set the priority manually.`,
      reason_codes: ["state.failed", `evidence.${extracted.status}`],
      evidence_refs: [],
      policy_version: config.policy_version,
      model_id: extracted.meta.model,
      classified_at: null,
      evidence: null,
    };
    const saved = await deps.saveClassification(ownerId, failed, task.version, null, {
      consequence_times: [], timing_questions: [], duration_questions: [], open_questions: [], refresh_due_at: null,
    });
    if (saved === "stale") return { outcome: "stale", classification: failed };
    return { outcome: "failed", classification: failed, questions: [], follow_up_questions: [], policy: null };
  }

  const extractedEvidence = extracted.evidence;
  const consequence = consequenceTiming(taskFromContract(task), extracted.trace, now, profile.timezone, context.dateOrder);
  const extractedConsequenceTimes = consequence.times;
  const dc009Questions = extracted.questions.map((q, i) => ({ kind: q.kind, ...asQuestion(q, i) }));
  const dc009Texts = new Set(dc009Questions.map((q) => q.question));
  const extractedTimingQuestions = [
    ...dc009Questions.filter((q) => TIMING_QUESTION_KINDS.includes(q.kind)).map(({ id, question }) => ({ id, question })),
    // An unresolvable date in the consequence's own clause ("late fee after 03/04") is unresolved timing too.
    ...consequence.questions.filter((q) => !dc009Texts.has(q)).map((question, i) => ({ id: `evidence.consequence_date.${i}`, question })),
  ];
  const duration_questions = dc009Questions.filter((q) => q.kind === "unclear_duration").map(({ id, question }) => ({ id, question }));
  // DC-011: the user's earlier answers about this same text still apply.
  const { evidence: policyEvidence, consequence_times, timing_questions } = applyAnswerOverrides(
    extractedEvidence, { consequence_times: extractedConsequenceTimes, timing_questions: extractedTimingQuestions }, state.answers);

  // --- Availability (needed up to the latest future deadline or consequence time) ------
  const horizon = [task.due_at, policyEvidence?.deadline_candidate ?? null, ...consequence_times]
    .filter((t): t is string => t !== null && Date.parse(t) > now.getTime())
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  let availability: AvailabilitySnapshot | null = null;
  let reserved: ReservedBlock[] = [];
  if (horizon !== null) {
    try {
      const from = isoSeconds(now);
      [availability, reserved] = await Promise.all([
        deps.getAvailabilitySnapshot(ownerId, from, horizon),
        deps.getReservedBlocks(ownerId, from, horizon),
      ]);
      if (availability.owner_id !== ownerId) availability = null; // never trust a foreign snapshot
    } catch {
      availability = null; // capacity becomes "unknown" -> a question, never an assumption
      reserved = [];
    }
  }

  // --- Deterministic policy (Section 4) ----------------------------------------------
  const policyInput: PolicyInput = {
    task: policyTask,
    evidence: policyEvidence,
    active_goal_ids: activeGoalIds,
    locks: state.locks,
    confirmations: state.confirmations,
    availability,
    reserved_blocks: reserved,
    consequence_times,
    timing_questions,
    duration_questions,
    now,
    timezone: profile.timezone,
    config,
  };
  const policy = classify(policyInput);

  const classification: Classification = {
    ...base,
    important: policy.important,
    urgent: policy.urgent,
    quadrant: policy.quadrant,
    state: policy.state,
    source: "evidence_policy",
    explanation: policy.explanation,
    reason_codes: policy.reason_codes,
    evidence_refs: policy.evidence_refs,
    policy_version: policy.policy_version,
    model_id: extracted.meta.model,
    classified_at: policy.state === "classified" ? isoSeconds(now) : null,
    evidence: extractedEvidence,
  };

  // Blocking questions come only from the policy (DC-009 timing/duration questions included).
  const questions: ServiceQuestion[] = policy.questions;
  const asked = new Set(questions.map((q) => q.id));
  const follow_up_questions: ServiceQuestion[] = dc009Questions
    .filter((q) => !asked.has(q.id))
    .map(({ id, question }) => ({ id, dimension: "evidence" as const, question }));

  // When capacity decided urgency, the result is only valid for that availability version.
  const saved = await deps.saveClassification(ownerId, classification, task.version, policy.capacity?.availability_version ?? null, {
    // Stored as extracted; the answers are applied again at every evaluation.
    consequence_times: extractedConsequenceTimes,
    timing_questions: extractedTimingQuestions,
    duration_questions,
    open_questions: questions,
    refresh_due_at: task.status === "open" ? nextRefreshAt(policyInput, policy) : null,
  });
  if (saved === "stale") return { outcome: "stale", classification };
  return { outcome: policy.state, classification, questions, follow_up_questions, policy };
}
