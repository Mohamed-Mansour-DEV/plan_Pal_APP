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
 */
import {
  classify, DEFAULT_POLICY_CONFIG,
  type AvailabilitySnapshot, type ClarificationQuestion, type Confirmations, type Locks,
  type PolicyConfig, type PolicyResult, type Quadrant, type ReservedBlock,
} from "@plan-pal/domain/classification";
import { contextFromProfile, taskFromContract, type ContractUserProfile } from "./contract.js";
import type { AdapterResult, ClassifyInput, ContractEvidence } from "./types.js";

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
   * Persist current classification + history entry atomically, ONLY if the task
   * is still at `expectedTaskVersion` (stale results never overwrite newer state).
   */
  saveClassification(ownerId: string, classification: Classification, expectedTaskVersion: number): Promise<"saved" | "stale">;
  now(): Date;
  config?: PolicyConfig;
}

export type ClassifyTaskResult =
  | { outcome: "not_found" }
  | { outcome: "stale"; classification: Classification }
  | {
      outcome: "classified" | "needs_clarification" | "failed";
      classification: Classification;
      questions: ServiceQuestion[];
      /** Present when the policy ran. */
      policy: PolicyResult | null;
    };

const NO_STATE: StoredClassificationState = {
  locks: { important_lock: false, important: null, urgent_lock: false, urgent: null },
  confirmations: { no_deadline: false, no_time_sensitive_consequence: false },
};

/** UTC instant without milliseconds (DC-002 UTCInstant pattern). */
const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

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

  // --- DC-009 evidence ---------------------------------------------------------
  const extracted = await deps.extractEvidence({ task: taskFromContract(task), context, now });

  if (!("evidence" in extracted)) {
    const failed: Classification = {
      ...base,
      important: null,
      urgent: null,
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
    const saved = await deps.saveClassification(ownerId, failed, task.version);
    if (saved === "stale") return { outcome: "stale", classification: failed };
    return { outcome: "failed", classification: failed, questions: [], policy: null };
  }

  const evidence = extracted.evidence;

  // --- Availability (only needed for a future deadline) ---------------------------
  const deadline = task.due_at ?? evidence.deadline_candidate;
  let availability: AvailabilitySnapshot | null = null;
  let reserved: ReservedBlock[] = [];
  if (deadline !== null && Date.parse(deadline) > now.getTime()) {
    try {
      const from = isoSeconds(now);
      [availability, reserved] = await Promise.all([
        deps.getAvailabilitySnapshot(ownerId, from, deadline),
        deps.getReservedBlocks(ownerId, from, deadline),
      ]);
      if (availability.owner_id !== ownerId) availability = null; // never trust a foreign snapshot
    } catch {
      availability = null; // capacity becomes "unknown" -> a question, never an assumption
      reserved = [];
    }
  }

  // --- Deterministic policy (Section 4) ----------------------------------------------
  const policy = classify({
    task: { id: task.id, owner_id: task.owner_id, version: task.version, due_at: task.due_at, duration_minutes: task.duration_minutes, goal_id: task.goal_id },
    evidence,
    active_goal_ids: profile.goals.filter((g) => g.active).map((g) => g.id),
    locks: state.locks,
    confirmations: state.confirmations,
    availability,
    reserved_blocks: reserved,
    now,
    timezone: profile.timezone,
    config,
  });

  const bothLocked = state.locks.important_lock && state.locks.urgent_lock;
  const classification: Classification = {
    ...base,
    important: policy.important,
    urgent: policy.urgent,
    quadrant: policy.quadrant,
    state: policy.state,
    source: bothLocked ? "manual" : "evidence_policy",
    explanation: policy.explanation,
    reason_codes: policy.reason_codes,
    evidence_refs: policy.evidence_refs,
    policy_version: policy.policy_version,
    model_id: extracted.meta.model,
    classified_at: policy.state === "classified" ? isoSeconds(now) : null,
    evidence,
  };

  const questions: ServiceQuestion[] = [
    ...policy.questions,
    ...extracted.questions.map((q, i) => ({ id: `evidence.${q.kind}.${i}`, dimension: "evidence" as const, question: q.text })),
  ];

  const saved = await deps.saveClassification(ownerId, classification, task.version);
  if (saved === "stale") return { outcome: "stale", classification };
  return { outcome: policy.state, classification, questions, policy };
}
