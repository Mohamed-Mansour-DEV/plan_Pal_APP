/**
 * Two-account fixtures (mirrors the DC-002 fixture set: two accounts).
 * Replace with imports from packages/contracts fixtures once available.
 */
import type { ContextSnapshot, TaskSnapshot } from "../../../apps/api/src/modules/classification/types.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";

/** Wed 2 Dec 2026, 15:44 in Europe/Istanbul (UTC+3). */
export const NOW = new Date("2026-12-02T12:44:00Z");

export const ALICE = "acct_alice";
export const BOB = "acct_bob";

export const aliceContext: ContextSnapshot = {
  ownerId: ALICE,
  version: 7,
  status: "provided",
  timezone: "Europe/Istanbul",
  goals: [
    { id: "goal_a_launch", ownerId: ALICE, title: "Launch the mobile app beta" },
    { id: "goal_a_health", ownerId: ALICE, title: "Run a half marathon" },
  ],
  responsibilities: ["Team lead for the mobile squad"],
};

export const bobGoalId = "goal_b_thesis";
export const bobContext: ContextSnapshot = {
  ownerId: BOB,
  version: 3,
  status: "provided",
  timezone: "America/New_York",
  goals: [{ id: bobGoalId, ownerId: BOB, title: "Finish thesis" }],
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
    id: "task_1",
    ownerId: ALICE,
    version: 4,
    title: "Submit beta build to TestFlight by Friday",
    notes: "Needed for the mobile app beta launch. Ask QA first.",
    ...partial,
  };
}

/** A well-formed model output; override pieces per test. */
export function modelOut(partial: Partial<ModelOutput> = {}): ModelOutput {
  return {
    importance: { value: "yes", quotes: ["Needed for the mobile app beta launch"], reason: "Serves the beta launch goal." },
    urgency: { value: "yes", quotes: ["by Friday"], reason: "Due this week." },
    goal_matches: [{ goal_id: "goal_a_launch", quote: "mobile app beta launch", rationale: "Directly serves the beta launch." }],
    date_mentions: [{ quote: "by Friday", kind: "deadline" }],
    questions: [],
    ...partial,
  };
}
