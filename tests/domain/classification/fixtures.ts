/**
 * Fixed fixtures for the DC-010 deterministic policy.
 * Blueprint 12: "Use fixed reference time and fixtures when testing deterministic policy."
 */
import type {
  AvailabilityInterval, AvailabilitySnapshot, Evidence, PolicyInput,
} from "../../../packages/domain/classification/index.js";
import { DEFAULT_POLICY_CONFIG } from "../../../packages/domain/classification/index.js";

/** Mon 7 Dec 2026, 13:00 in Europe/Istanbul (UTC+3, no DST). */
export const NOW = new Date("2026-12-07T10:00:00Z");
export const TZ = "Europe/Istanbul";

export const OWNER = "11111111-1111-4111-8111-111111111111";
export const TASK_ID = "c0000000-0000-4000-8000-000000000010";
export const GOAL_COURSE = "a0000000-0000-4000-8000-000000000011"; // "Pass the course"
export const GOAL_CERT = "a0000000-0000-4000-8000-000000000012"; // "Earn the cloud certification"
export const INACTIVE_GOAL = "a0000000-0000-4000-8000-000000000099";

/** End of a local Istanbul day (23:59:59 local = 20:59:59Z), as DC-009 produces. */
export const endOfLocalDay = (ymd: string) => `${ymd}T20:59:59Z`;

/** Weekday working hours 09:00-17:00 Istanbul (06:00-14:00Z) for `days` days from NOW's date. */
export function workingHours(days: number, startYmd = "2026-12-07"): AvailabilityInterval[] {
  const out: AvailabilityInterval[] = [];
  const base = Date.parse(`${startYmd}T00:00:00Z`);
  for (let d = 0; d < days; d++) {
    const day = new Date(base + d * 86_400_000);
    const dow = day.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const ymd = day.toISOString().slice(0, 10);
    out.push({
      id: `b0000000-0000-4000-8000-${String(d).padStart(12, "0")}`,
      owner_id: OWNER,
      version: 1,
      start_at: `${ymd}T06:00:00Z`,
      end_at: `${ymd}T14:00:00Z`,
    });
  }
  return out;
}

export function snapshot(intervals: AvailabilityInterval[], version = 3): AvailabilitySnapshot {
  return { owner_id: OWNER, timezone: TZ, version, intervals };
}

export const emptyEvidence = (): Evidence => ({
  goal_matches: [],
  critical_obligation: { value: null, evidence: null },
  explicit_low_impact: { value: null, evidence: null },
  deadline_candidate: null,
  time_sensitive_consequence: { value: null, evidence: null },
  duration_candidate_minutes: null,
  ambiguities: [],
});

type InputPatch = Omit<Partial<PolicyInput>, "task" | "evidence" | "locks" | "confirmations"> & {
  task?: Partial<PolicyInput["task"]>;
  evidence?: Partial<Evidence> | null;
  locks?: Partial<PolicyInput["locks"]>;
  confirmations?: Partial<PolicyInput["confirmations"]>;
};

export function input(patch: InputPatch = {}): PolicyInput {
  const { task, evidence, locks, confirmations, ...rest } = patch;
  return {
    task: { id: TASK_ID, owner_id: OWNER, version: 1, due_at: null, duration_minutes: null, goal_id: null, ...task },
    evidence: evidence === null ? null : { ...emptyEvidence(), ...evidence },
    active_goal_ids: [GOAL_COURSE, GOAL_CERT],
    locks: { important_lock: false, important: null, urgent_lock: false, urgent: null, ...locks },
    confirmations: { no_deadline: false, no_time_sensitive_consequence: false, ...confirmations },
    availability: snapshot(workingHours(70)),
    reserved_blocks: [],
    consequence_times: [],
    timing_questions: [],
    duration_questions: [],
    now: NOW,
    timezone: TZ,
    config: DEFAULT_POLICY_CONFIG,
    ...rest,
  };
}

/** Building blocks for evidence fixtures. */
export const goal = (goal_id: string, reason: string) => ({ goal_id, reason });
export const yes = (evidence: string) => ({ value: true, evidence });
export const no = (evidence: string) => ({ value: false, evidence });
