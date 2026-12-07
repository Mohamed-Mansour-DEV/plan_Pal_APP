/**
 * Property-style checks: 3000 seeded pseudo-random inputs (same seed every run,
 * so failures are reproducible). Each result must satisfy the invariants that
 * Section 4 and DC-002 require, whatever the combination of evidence.
 */
import { describe, expect, it } from "vitest";
import {
  classify, mapQuadrant, MAX_EXPLANATION, MAX_REASON_CODE,
  type Evidence, type EvidenceFlag, type PolicyInput,
} from "../../../packages/domain/classification/index.js";
import { endOfLocalDay, GOAL_CERT, GOAL_COURSE, INACTIVE_GOAL, input, NOW, OWNER, snapshot, workingHours } from "./fixtures.js";

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEADLINES = [
  null, "2026-12-06T10:00:00Z", "2026-12-07T10:00:00Z", endOfLocalDay("2026-12-07"), endOfLocalDay("2026-12-08"),
  "2026-12-09T09:59:59Z", "2026-12-09T10:00:00Z", "2026-12-09T10:00:01Z", "2026-12-12T10:00:00Z", endOfLocalDay("2027-01-07"),
];

function randomInput(r: () => number): PolicyInput {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const flag = (): EvidenceFlag => pick([
    { value: null, evidence: null }, { value: true, evidence: '"quote" (title)' }, { value: false, evidence: '"quote" (notes)' }, { value: false, evidence: null },
  ]);
  const evidence: Partial<Evidence> | null = r() < 0.1 ? null : {
    goal_matches: pick([[], [{ goal_id: GOAL_COURSE, reason: "r" }], [{ goal_id: INACTIVE_GOAL, reason: "r" }], [{ goal_id: GOAL_CERT, reason: "r" }]]),
    critical_obligation: flag(),
    explicit_low_impact: flag(),
    time_sensitive_consequence: flag(),
    deadline_candidate: pick(DEADLINES),
    duration_candidate_minutes: pick([null, 15, 60, 480]),
  };
  const lock = () => (r() < 0.15 ? { on: true, v: pick([true, false, null]) } : { on: false, v: null });
  const il = lock();
  const ul = lock();
  return input({
    task: {
      due_at: pick(DEADLINES),
      duration_minutes: pick([null, 15, 90, 240, 480]),
      goal_id: pick([null, null, GOAL_COURSE, INACTIVE_GOAL]),
    },
    evidence,
    locks: { important_lock: il.on, important: il.v, urgent_lock: ul.on, urgent: ul.v },
    confirmations: { no_deadline: r() < 0.2, no_time_sensitive_consequence: r() < 0.2 },
    availability: pick([null, snapshot([]), snapshot(workingHours(70)), snapshot(workingHours(3))]),
    reserved_blocks: r() < 0.3 ? [{ id: "d1", task_id: "other", start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T14:00:00Z" }] : [],
    consequence_times: pick([[], [], [endOfLocalDay("2026-12-08")], ["2026-12-12T20:59:59Z"], ["2026-12-06T10:00:00Z", "2026-12-12T20:59:59Z"]]),
    timing_questions: r() < 0.15 ? [{ id: "evidence.ambiguous_date.0", question: 'Does "03/04" mean 3 April or 4 March?' }] : [],
    duration_questions: r() < 0.15 ? [{ id: "evidence.unclear_duration.0", question: "How long will this take?" }] : [],
  });
}

describe("Section 4 invariants hold for 3000 generated inputs", () => {
  const r = rng(20261207);
  const cases = Array.from({ length: 3000 }, () => randomInput(r));

  it("quadrant is set exactly when both dimensions are known, and matches 4.5", () => {
    for (const c of cases) {
      const out = classify(c);
      expect(out.quadrant).toBe(mapQuadrant(out.important, out.urgent));
      expect(out.state).toBe(out.quadrant ? "classified" : "needs_clarification");
    }
  });

  it("Q4 only with an explicit 'not important' AND an explicit 'not urgent' basis (never from missing input)", () => {
    for (const c of cases) {
      const out = classify(c);
      if (out.quadrant !== "Q4") continue;
      expect(out.importance.reasons.some((x) => x === "importance.locked" || x === "importance.explicit_low_impact")).toBe(true);
      expect(out.urgency.reasons.some((x) => ["urgency.locked", "urgency.deadline_beyond_window", "urgency.consequence_beyond_window", "urgency.no_time_pressure_confirmed", "urgency.no_time_pressure_stated"].includes(x))).toBe(true);
    }
  });

  it("every unresolved dimension asks at least one targeted question", () => {
    for (const c of cases) {
      const out = classify(c);
      if (out.important === null) expect(out.questions.some((q) => q.dimension === "importance")).toBe(true);
      if (out.urgent === null) expect(out.questions.some((q) => q.dimension === "urgency")).toBe(true);
      if (out.state === "classified") expect(out.questions).toEqual([]);
    }
  });

  it("a user lock with a value always wins", () => {
    for (const c of cases) {
      const out = classify(c);
      if (c.locks.important_lock && c.locks.important !== null) expect(out.important).toBe(c.locks.important);
      if (c.locks.urgent_lock && c.locks.urgent !== null) expect(out.urgent).toBe(c.locks.urgent);
    }
  });

  it("an open timing question never coexists with a decided urgency, unless the user locked urgency", () => {
    for (const c of cases) {
      const out = classify(c);
      if (c.timing_questions.length > 0 && !(c.locks.urgent_lock && c.locks.urgent !== null)) expect(out.urgent).toBeNull();
    }
  });

  it("a verified consequence within 48h is never ignored: urgency is never false unless locked", () => {
    for (const c of cases) {
      const out = classify(c);
      const soon = c.consequence_times.some((t) => Date.parse(t) - NOW.getTime() <= 48 * 3_600_000);
      if (c.evidence?.time_sensitive_consequence.value === true && soon && !c.locks.urgent_lock) expect(out.urgent).not.toBe(false);
    }
  });

  it("a consequence with unknown timing never makes the task 'not urgent', unless locked", () => {
    for (const c of cases) {
      const out = classify(c);
      if (c.evidence?.time_sensitive_consequence.value === true && c.consequence_times.length === 0 && !c.locks.urgent_lock) {
        expect(out.urgent).not.toBe(false);
      }
    }
  });

  it("never invents a deadline", () => {
    for (const c of cases) {
      const out = classify(c);
      if (out.effective_deadline !== null) expect([c.task.due_at, c.evidence?.deadline_candidate]).toContain(out.effective_deadline);
    }
  });

  it("DC-002 bounds hold: explanation, unique reason codes, unique evidence refs", () => {
    for (const c of cases) {
      const out = classify(c);
      expect(out.explanation.length).toBeLessThanOrEqual(MAX_EXPLANATION);
      expect(out.explanation.length).toBeGreaterThan(0);
      expect(new Set(out.reason_codes).size).toBe(out.reason_codes.length);
      expect(out.reason_codes.every((x) => x.length > 0 && x.length <= MAX_REASON_CODE)).toBe(true);
      expect(new Set(out.evidence_refs).size).toBe(out.evidence_refs.length);
      expect(out.reason_codes[0]).toBe(out.quadrant ? `quadrant.${out.quadrant}` : "state.needs_clarification");
    }
  });

  it("is deterministic and does not mutate its input", () => {
    for (const c of cases.slice(0, 500)) {
      const before = JSON.stringify(c);
      expect(classify(c)).toEqual(classify(c));
      expect(JSON.stringify(c)).toBe(before);
    }
  });

  it("uses only the injected clock and the owner's data", () => {
    expect(NOW.toISOString()).toBe("2026-12-07T10:00:00.000Z");
    expect(cases.every((c) => c.task.owner_id === OWNER)).toBe(true);
  });
});
