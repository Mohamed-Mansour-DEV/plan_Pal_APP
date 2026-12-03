/**
 * Two-account fixtures (mirrors the DC-002 fixture set: two accounts, UUID ids).
 */
import type { ContextSnapshot, TaskSnapshot } from "../../../apps/api/src/modules/classification/types.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";

/** Wed 2 Dec 2026, 15:44 in Europe/Istanbul (UTC+3). */
export const NOW = new Date("2026-12-02T12:44:00Z");

export const ALICE = "11111111-1111-4111-8111-111111111111";
export const BOB = "22222222-2222-4222-8222-222222222222";

export const GOAL_LAUNCH = "a0000000-0000-4000-8000-000000000001";
export const GOAL_HEALTH = "a0000000-0000-4000-8000-000000000002";
export const bobGoalId = "b0000000-0000-4000-8000-000000000001";
/** A well-formed UUID that belongs to nobody. */
export const UNKNOWN_GOAL = "00000000-0000-4000-8000-000000000999";

export const aliceContext: ContextSnapshot = {
  ownerId: ALICE,
  version: 7,
  status: "provided",
  timezone: "Europe/Istanbul",
  goals: [
    { id: GOAL_LAUNCH, ownerId: ALICE, title: "Launch the mobile app beta", description: null },
    { id: GOAL_HEALTH, ownerId: ALICE, title: "Run a half marathon", description: null },
  ],
  responsibilities: ["Team lead for the mobile squad"],
};

export const bobContext: ContextSnapshot = {
  ownerId: BOB,
  version: 3,
  status: "provided",
  timezone: "America/New_York",
  goals: [{ id: bobGoalId, ownerId: BOB, title: "Finish thesis", description: null }],
  responsibilities: [],
};

export const aliceSkippedContext: ContextSnapshot = {
  ownerId: ALICE,
  version: 1,
  status: "skipped",
  timezone: "Europe/Istanbul",
  goals: [],
  responsibilities: [],
};

export function task(partial: Partial<TaskSnapshot> = {}): TaskSnapshot {
  return {
    id: "c0000000-0000-4000-8000-000000000001",
    ownerId: ALICE,
    version: 4,
    title: "Submit beta build to TestFlight by Friday",
    notes: "Needed for the mobile app beta launch. Ask QA first. Takes about 2 hours.",
    consequence: null,
    ...partial,
  };
}

/** A well-formed model output; override pieces per test. */
export function modelOut(partial: Partial<ModelOutput> = {}): ModelOutput {
  return {
    critical_obligation: { value: "yes", quotes: ["Needed for the mobile app beta launch"], reason: "The launch depends on it." },
    explicit_low_impact: { value: "no", quotes: [], reason: "" },
    time_sensitive_consequence: { value: "unknown", quotes: [], reason: "" },
    goal_matches: [{ goal_id: GOAL_LAUNCH, quote: "mobile app beta launch", rationale: "Directly serves the beta launch." }],
    date_mentions: [{ quote: "by Friday", kind: "deadline" }],
    duration_mentions: [{ quote: "about 2 hours" }],
    questions: [],
    ...partial,
  };
}
