/**
 * DC-010 deterministic Eisenhower policy: types.
 *
 * Source of truth: Execution Blueprint v1.0, Section 4 (4.3 importance,
 * 4.4 urgency, 4.5 quadrant mapping, 4.6 reference examples) and the DC-002
 * contract shapes (`Evidence`, `Classification`, `Availability`).
 *
 * This package is pure: no I/O, no clock, no randomness. Same input => same output.
 */

// ---------------------------------------------------------------------------
// DC-002 shapes used as input (mirrors contracts.schema.json; validated in tests)
// ---------------------------------------------------------------------------

export interface EvidenceFlag {
  value: boolean | null;
  evidence: string | null;
}

/** DC-002 `#/$defs/Evidence`, as produced by DC-009. */
export interface Evidence {
  goal_matches: { goal_id: string; reason: string }[];
  critical_obligation: EvidenceFlag;
  explicit_low_impact: EvidenceFlag;
  /** UTC instant or null. */
  deadline_candidate: string | null;
  time_sensitive_consequence: EvidenceFlag;
  duration_candidate_minutes: number | null;
  ambiguities: string[];
}

/** DC-002 `#/$defs/Availability`; half-open [start_at, end_at) in UTC. */
export interface AvailabilityInterval {
  id: string;
  owner_id: string;
  version: number;
  start_at: string;
  end_at: string;
}

/**
 * Agreed with B on 2026-12-07 (shared decision):
 * getAvailabilitySnapshot(ownerId, fromUtc, toUtc) -> AvailabilitySnapshot.
 */
export interface AvailabilitySnapshot {
  owner_id: string;
  timezone: string;
  version: number;
  intervals: AvailabilityInterval[];
}

/** Existing saved schedule block (DC-002 ScheduleBlock subset). Never a proposal. */
export interface ReservedBlock {
  id: string;
  task_id: string;
  start_at: string;
  end_at: string;
}

export type Quadrant = "Q1" | "Q2" | "Q3" | "Q4";

// ---------------------------------------------------------------------------
// Policy input
// ---------------------------------------------------------------------------

export interface PolicyTask {
  id: string;
  owner_id: string;
  version: number;
  /** User-entered deadline (UTC) or null. */
  due_at: string | null;
  /** User-entered duration (15-480) or null. */
  duration_minutes: number | null;
  /** User-linked goal (explicit field, not prose inference) or null. */
  goal_id: string | null;
}

/** Current user locks (DC-002 Classification.important_lock / urgent_lock). */
export interface Locks {
  important_lock: boolean;
  important: boolean | null;
  urgent_lock: boolean;
  urgent: boolean | null;
}

/**
 * Answers the user has confirmed through clarification (DC-011 records them).
 * Section 4.4 rule 5: "If the user confirms no deadline/time-sensitive
 * consequence, urgency is false."
 */
export interface Confirmations {
  no_deadline: boolean;
  no_time_sensitive_consequence: boolean;
  /**
   * DC-011: the user's own clarification answer ("important" / "not important",
   * "urgent" / "not urgent"). It resolves an unknown or contradictory dimension
   * and is respected like a lock, but it is not a lock: it is the user's evidence,
   * and "return to automatic" removes locks only.
   */
  important?: boolean | null;
  urgent?: boolean | null;
}

export interface PolicyConfig {
  /** Section 4.4: configurable product default, 48 hours. */
  urgency_window_hours: number;
  policy_version: string;
}

/** A question raised outside the policy (by DC-009) that the policy must respect. */
export interface OpenQuestion {
  id: string;
  question: string;
}

export interface PolicyInput {
  task: PolicyTask;
  /** DC-009 evidence, or null when no evidence is available (deterministic-only). */
  evidence: Evidence | null;
  /** IDs of the user's ACTIVE goals (DC-007). Used to validate goal links. */
  active_goal_ids: string[];
  locks: Locks;
  confirmations: Confirmations;
  /** Availability between now and the deadline, or null when not loaded. */
  availability: AvailabilitySnapshot | null;
  /** Existing saved blocks in the same range (other tasks' reservations). */
  reserved_blocks: ReservedBlock[];
  /**
   * Verified UTC instants at which the described time-sensitive consequence
   * happens (DC-009 dates tied to the consequence, e.g. "late fee tomorrow").
   * Used only when time_sensitive_consequence is true. Never a deadline.
   */
  consequence_times: string[];
  /** Unresolved DC-009 timing questions (ambiguous date, unclear or conflicting deadline). */
  timing_questions: OpenQuestion[];
  /** Unresolved DC-009 duration questions. */
  duration_questions: OpenQuestion[];
  /** Injected reference time. */
  now: Date;
  /** User's IANA timezone (DC-007), used only to word dates in explanations. */
  timezone: string;
  config: PolicyConfig;
}

// ---------------------------------------------------------------------------
// Policy output
// ---------------------------------------------------------------------------

export type Dimension = "importance" | "urgency";

/** A targeted clarification question (shape matches DC-002 CommandQuestion). */
export interface ClarificationQuestion {
  id: string;
  dimension: Dimension;
  question: string;
}

export interface DimensionDecision {
  value: boolean | null;
  /** Stable machine reason codes, e.g. "importance.goal_contribution". */
  reasons: string[];
  /** Human-readable sentence for the explanation. */
  explanation: string;
  /** References to the evidence that decided it, e.g. "evidence.goal_matches[0]". */
  evidence_refs: string[];
  questions: ClarificationQuestion[];
}

export interface CapacityCheck {
  /** Unreserved available minutes in [now, deadline). */
  available_minutes: number;
  duration_minutes: number | null;
  availability_version: number;
  /** true = capacity warning (available <= duration). null = cannot tell. */
  insufficient: boolean | null;
}

export interface PolicyResult {
  important: boolean | null;
  urgent: boolean | null;
  /** Never set unless BOTH dimensions are known (Section 4.5). */
  quadrant: Quadrant | null;
  state: "classified" | "needs_clarification";
  importance: DimensionDecision;
  urgency: DimensionDecision;
  capacity: CapacityCheck | null;
  reason_codes: string[];
  evidence_refs: string[];
  explanation: string;
  questions: ClarificationQuestion[];
  /** The deadline actually used (UTC), or null. */
  effective_deadline: string | null;
  policy_version: string;
}

export const QUADRANT_LABEL: Record<Quadrant, string> = {
  Q1: "Do first",
  Q2: "Schedule",
  Q3: "Handle quickly",
  Q4: "Consider later",
};

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  urgency_window_hours: 48,
  policy_version: "dc011-policy-2",
};
