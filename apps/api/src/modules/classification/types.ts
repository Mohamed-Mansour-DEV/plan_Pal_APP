/**
 * DC-009 input/output types.
 *
 * OUTPUT: `SuccessResult.evidence` is exactly the DC-002 `Evidence` contract
 * (packages/contracts/schemas/contracts.schema.json#/$defs/Evidence).
 * Quadrant / important / urgent are NOT produced here; the deterministic
 * policy in DC-010 derives them from this evidence.
 *
 * `trace` keeps the verified text spans behind every evidence value, so each
 * value stays traceable to the exact words of the task.
 */

// ---------------------------------------------------------------------------
// Input (snapshot loaded by the caller through DC-007 / DC-008 owner-scoped services).
// Use contextFromProfile() / taskFromContract() in contract.ts to build these
// from the DC-002 UserProfile and Task shapes.
// ---------------------------------------------------------------------------

export interface TaskSnapshot {
  id: string;
  ownerId: string;
  /** DC-008 optimistic-concurrency version. Recorded in meta for staleness checks. */
  version: number;
  title: string;
  notes?: string | null;
  /** DC-002 Task.consequence: user-entered text, citable like title/notes. */
  consequence?: string | null;
}

export interface GoalSnapshot {
  id: string;
  ownerId: string;
  title: string;
  description?: string | null;
}

export interface ContextSnapshot {
  ownerId: string;
  /** DC-002 UserProfile.context_version. */
  version: number;
  /** "skipped" = the user gave no goals or responsibilities (represented explicitly). */
  status: "provided" | "skipped";
  /** IANA timezone, already validated by DC-007 (re-checked defensively here). */
  timezone: string;
  /** Active goals only. */
  goals: GoalSnapshot[];
  /** Active responsibility titles. Context for the model; not citable as goal evidence. */
  responsibilities: string[];
  /** Optional; only used for numeric dates like 03/04. Absent => such dates become questions. */
  dateOrder?: "DMY" | "MDY" | "YMD";
}

export interface ClassifyInput {
  task: TaskSnapshot;
  context: ContextSnapshot;
  /** Injected clock. Never read Date.now() inside the adapter. */
  now: Date;
}

// ---------------------------------------------------------------------------
// DC-002 contract shapes (mirrors #/$defs/Evidence; validated in contract.test.ts)
// ---------------------------------------------------------------------------

export interface ContractGoalMatch {
  goal_id: string;
  /** 1..500 chars; includes the quoted task words. */
  reason: string;
}

export interface ContractEvidenceFlag {
  value: boolean | null;
  /** Required (non-null) when value is true. */
  evidence: string | null;
}

export interface ContractEvidence {
  goal_matches: ContractGoalMatch[];
  critical_obligation: ContractEvidenceFlag;
  explicit_low_impact: ContractEvidenceFlag;
  /** UTC instant, e.g. 2026-12-04T20:59:59Z, or null. */
  deadline_candidate: string | null;
  time_sensitive_consequence: ContractEvidenceFlag;
  /** 15..480 or null. */
  duration_candidate_minutes: number | null;
  /** Human-readable open questions (1..500 chars each). */
  ambiguities: string[];
}

// ---------------------------------------------------------------------------
// Trace (DC-009 internal; for traceability, logging and the clarification UI)
// ---------------------------------------------------------------------------

export type TextField = "title" | "notes" | "consequence";

/** A verified span of the task text. Offsets are [start, end) into that field. */
export interface Span {
  field: TextField;
  start: number;
  end: number;
  text: string;
}

export type FlagName = "critical_obligation" | "explicit_low_impact" | "time_sensitive_consequence";

export interface FlagTrace {
  value: boolean | null;
  evidence: Span[];
  reason: string;
}

export interface GoalMatchTrace {
  goalId: string;
  evidence: Span;
  rationale: string;
}

export type DateKind = "deadline" | "start" | "scheduled" | "other";

export interface DateCandidate {
  kind: DateKind;
  evidence: Span;
  /** Local calendar date in the user's timezone, YYYY-MM-DD. */
  date: string;
  /** Local wall-clock time HH:mm if the text gave one, else null. */
  time: string | null;
  timezone: string;
  /** The UTC instant used for deadline_candidate (end of local day when no time was given). */
  utc: string;
}

export interface DurationTrace {
  minutes: number;
  evidence: Span;
}

export interface ClarifyingQuestion {
  kind: "ambiguous_date" | "unclear_deadline" | "conflicting_deadlines" | "unclear_duration" | "model_question";
  text: string;
  /** Span the question is about, when there is one. */
  evidence: Span | null;
}

export interface Rejection {
  field: FlagName | "goal_matches" | "date_mentions" | "duration_mentions" | "questions";
  reason:
    | "quote_not_found"
    | "quote_invalid"
    | "goal_not_owned"
    | "goal_not_supported"
    | "goal_contradicted"
    | "flag_not_supported"
    | "no_context"
    | "duplicate"
    | "unsupported_yes"
    | "limit_exceeded";
  detail: string;
}

export interface EvidenceTrace {
  goalMatches: GoalMatchTrace[];
  flags: Record<FlagName, FlagTrace>;
  deadline: DateCandidate | null;
  /** Other verified dates (start / scheduled / other); never used as the deadline. */
  otherDates: DateCandidate[];
  duration: DurationTrace | null;
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export interface ResultMeta {
  promptVersion: string;
  schemaVersion: string;
  taskId: string;
  taskVersion: number;
  contextVersion: number;
  contextStatus: "provided" | "skipped";
  model: string;
  providerResponseId: string | null;
  idempotencyKey: string;
  latencyMs: number;
}

export type SuccessStatus = "ok" | "needs_clarification";
export type FailureStatus =
  | "refused"
  | "timeout"
  | "incomplete"
  | "malformed_output"
  | "provider_error"
  | "invalid_input";

export interface SuccessResult {
  status: SuccessStatus;
  /** Exactly the DC-002 Evidence contract. */
  evidence: ContractEvidence;
  trace: EvidenceTrace;
  questions: ClarifyingQuestion[];
  /** Everything the model claimed that failed verification. */
  rejected: Rejection[];
  meta: ResultMeta;
}

/** DC-002 ErrorEnvelope.error.code values this adapter can produce. */
export type ContractErrorCode = "VALIDATION_ERROR" | "PROVIDER_UNAVAILABLE";

export interface FailureResult {
  status: FailureStatus;
  error: { code: string; contractCode: ContractErrorCode; message: string; retryable: boolean };
  meta: ResultMeta;
}

export type AdapterResult = SuccessResult | FailureResult;
