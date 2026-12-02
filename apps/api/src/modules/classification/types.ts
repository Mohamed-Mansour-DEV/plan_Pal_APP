/**
 * DC-009 input/output types.
 *
 * INTEGRATION NOTE: these mirror what DC-007 (profile/context) and DC-008 (tasks)
 * provide. When packages/contracts (DC-002) already defines equivalent types,
 * replace these with imports from there and keep only the adapter-internal ones.
 */

// ---------------------------------------------------------------------------
// Input (snapshot loaded by the caller through DC-007 / DC-008 owner-scoped services)
// ---------------------------------------------------------------------------

export interface TaskSnapshot {
  id: string;
  ownerId: string;
  /** DC-008 optimistic-concurrency version. Recorded in meta for staleness checks. */
  version: number;
  title: string;
  notes?: string | null;
  // NOTE: list_id / list name are deliberately NOT part of the snapshot.
  // Lists are private and are not needed to classify the task.
}

export interface GoalSnapshot {
  id: string;
  ownerId: string;
  title: string;
}

export interface ContextSnapshot {
  ownerId: string;
  /** DC-007 context version; increments on semantic changes. */
  version: number;
  /** DC-007 represents skipped onboarding context explicitly. */
  status: "provided" | "skipped";
  /** IANA timezone, already validated by DC-007 (re-checked defensively here). */
  timezone: string;
  goals: GoalSnapshot[];
  responsibilities: string[];
  /**
   * Optional date-order preference used ONLY for resolving numeric dates like 03/04.
   * If absent, numeric dates where both parts are <= 12 are treated as ambiguous.
   */
  dateOrder?: "DMY" | "MDY" | "YMD";
}

export interface ClassifyInput {
  task: TaskSnapshot;
  context: ContextSnapshot;
  /** Injected clock. Never read Date.now() inside the adapter. */
  now: Date;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export type TextField = "title" | "notes";

/** A verified, traceable span of the task text. Offsets are [start, end) into that field. */
export interface Span {
  field: TextField;
  start: number;
  end: number;
  text: string;
}

export type Tristate = "yes" | "no" | "unknown";

export interface Signal {
  value: Tristate;
  /** Verified spans supporting a "yes". Empty for "no"/"unknown". */
  evidence: Span[];
  reason: string;
}

export interface GoalMatch {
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
}

export interface ClarifyingQuestion {
  kind: "ambiguous_date" | "model_question";
  text: string;
  /** Span the question is about, when there is one. */
  evidence: Span | null;
}

export interface Rejection {
  field: "importance" | "urgency" | "goal_matches" | "date_mentions" | "questions";
  reason:
    | "quote_not_found"
    | "quote_invalid"
    | "goal_not_owned"
    | "no_context"
    | "duplicate"
    | "unsupported_yes"
    | "limit_exceeded";
  detail: string;
}

/**
 * Eisenhower-style quadrant derived IN CODE from the two signals, never taken
 * from the model, so the DC-002 quadrant/boolean invariant cannot be violated.
 * Map these to the DC-002 enum if it uses different names.
 */
export type Quadrant = "Q1_important_urgent" | "Q2_important_not_urgent" | "Q3_not_important_urgent" | "Q4_not_important_not_urgent";

export interface Evidence {
  importance: Signal;
  urgency: Signal;
  /** null unless both signals are yes/no. */
  quadrant: Quadrant | null;
  goalMatches: GoalMatch[];
  dateCandidates: DateCandidate[];
}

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
  evidence: Evidence;
  questions: ClarifyingQuestion[];
  /** Everything the model claimed that failed verification, for traceability. */
  rejected: Rejection[];
  meta: ResultMeta;
}

/**
 * INTEGRATION NOTE: `error` follows a {code, message, retryable} shape.
 * Map it onto the DC-002 error envelope at the API boundary.
 */
export interface FailureResult {
  status: FailureStatus;
  error: { code: string; message: string; retryable: boolean };
  meta: ResultMeta;
}

export type AdapterResult = SuccessResult | FailureResult;
