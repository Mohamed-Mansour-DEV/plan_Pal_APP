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
 * Dates DC-009 verified next to a time-sensitive consequence ("late fee
 * tomorrow") are passed as consequence times, separately from the deadline.
 */
import {
  classify, DEFAULT_POLICY_CONFIG,
  type AvailabilitySnapshot, type ClarificationQuestion, type Confirmations, type Locks,
  type PolicyConfig, type PolicyResult, type Quadrant, type ReservedBlock,
} from "@plan-pal/domain/classification";
import { contextFromProfile, taskFromContract, type ContractUserProfile } from "./contract.js";
import type { AdapterResult, ClarifyingQuestion, ClassifyInput, ContractEvidence, EvidenceTrace, Span } from "./types.js";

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

/** True when nothing but a sentence-internal gap separates two spans of the same text. */
function sameSentence(text: string, a: Span, b: Span): boolean {
  const lo = Math.min(a.end, b.end);
  const hi = Math.max(a.start, b.start);
  return hi <= lo || !/[.!?;\n]/.test(text.slice(lo, hi));
}

/**
 * When the described time-sensitive consequence happens: verified dates that
 * are in the task's consequence field, or in the same sentence as the verified
 * consequence quote. Independent of the task's deadline.
 */
export function consequenceTimes(task: Pick<ServiceTask, "title" | "notes" | "consequence">, trace: EvidenceTrace): string[] {
  const flag = trace.flags.time_sensitive_consequence;
  if (flag.value !== true) return [];
  const text = { title: task.title, notes: task.notes, consequence: task.consequence ?? "" };
  const dates = [...(trace.deadline ? [trace.deadline] : []), ...trace.otherDates];
  const times = dates
    .filter((d) => d.evidence.field === "consequence" ||
      flag.evidence.some((s) => s.field === d.evidence.field && sameSentence(text[s.field], s, d.evidence)))
    .map((d) => d.utc);
  return [...new Set(times)];
}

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
    const saved = await deps.saveClassification(ownerId, manual, task.version, null);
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
    const saved = await deps.saveClassification(ownerId, failed, task.version, null);
    if (saved === "stale") return { outcome: "stale", classification: failed };
    return { outcome: "failed", classification: failed, questions: [], follow_up_questions: [], policy: null };
  }

  const evidence = extracted.evidence;
  const consequence_times = consequenceTimes(task, extracted.trace);
  const dc009Questions = extracted.questions.map((q, i) => ({ kind: q.kind, ...asQuestion(q, i) }));
  const timing_questions = dc009Questions.filter((q) => TIMING_QUESTION_KINDS.includes(q.kind)).map(({ id, question }) => ({ id, question }));
  const duration_questions = dc009Questions.filter((q) => q.kind === "unclear_duration").map(({ id, question }) => ({ id, question }));

  // --- Availability (needed up to the latest future deadline or consequence time) ------
  const horizon = [task.due_at, evidence.deadline_candidate, ...consequence_times]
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
  const policy = classify({
    task: policyTask,
    evidence,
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
  });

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
    evidence,
  };

  // Blocking questions come only from the policy (DC-009 timing/duration questions included).
  const questions: ServiceQuestion[] = policy.questions;
  const asked = new Set(questions.map((q) => q.id));
  const follow_up_questions: ServiceQuestion[] = dc009Questions
    .filter((q) => !asked.has(q.id))
    .map(({ id, question }) => ({ id, dimension: "evidence" as const, question }));

  // When capacity decided urgency, the result is only valid for that availability version.
  const saved = await deps.saveClassification(ownerId, classification, task.version, policy.capacity?.availability_version ?? null);
  if (saved === "stale") return { outcome: "stale", classification };
  return { outcome: policy.state, classification, questions, follow_up_questions, policy };
}
