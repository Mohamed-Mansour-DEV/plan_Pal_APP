/**
 * Execution Blueprint v1.0, Section 4.6 Reference examples.
 * DC-010 acceptance: "All six reference examples produce specified states."
 *
 * Each example is expressed as validated DC-002 Evidence (what DC-009 returns
 * for that context) plus task fields, at a fixed reference time.
 */
import { describe, expect, it } from "vitest";
import { classify } from "../../../packages/domain/classification/index.js";
import {
  endOfLocalDay, GOAL_CERT, GOAL_COURSE, goal, input, NOW, OWNER, snapshot, yes,
} from "./fixtures.js";

describe("Section 4.6 reference examples", () => {
  it("Reference 1: assessed assignment due tomorrow + 'pass the course' goal -> Q1", () => {
    const r = classify(input({
      evidence: {
        goal_matches: [goal(GOAL_COURSE, 'Task text: "assessed assignment" (title)')],
        critical_obligation: yes('"Submit assessed assignment" (title)'),
        deadline_candidate: endOfLocalDay("2026-12-08"), // "tomorrow"
      },
    }));
    expect(r.quadrant).toBe("Q1");
    expect(r.state).toBe("classified");
    expect(r.important).toBe(true);
    expect(r.urgent).toBe(true);
    expect(r.reason_codes).toEqual(expect.arrayContaining([
      "importance.goal_contribution", "importance.critical_obligation", "urgency.deadline_within_window",
    ]));
  });

  it("Reference 2: certification study next month + credential goal + ample time -> Q2", () => {
    const r = classify(input({
      task: { duration_minutes: 240 },
      evidence: {
        goal_matches: [goal(GOAL_CERT, 'Task text: "certification" (title)')],
        deadline_candidate: endOfLocalDay("2027-01-07"), // "next month"
      },
    }));
    expect(r.quadrant).toBe("Q2");
    expect(r.important).toBe(true);
    expect(r.urgent).toBe(false);
    expect(r.reason_codes).toContain("urgency.deadline_beyond_window");
    expect(r.capacity!.insufficient).toBe(false);
  });

  it("Reference 3: optional coupon expiring tonight, explicitly not needed -> Q3", () => {
    const r = classify(input({
      evidence: {
        explicit_low_impact: yes('"not needed" (notes)'),
        time_sensitive_consequence: yes('"expires tonight" (title)'),
        deadline_candidate: endOfLocalDay("2026-12-07"), // tonight
      },
    }));
    expect(r.quadrant).toBe("Q3");
    expect(r.important).toBe(false);
    expect(r.urgent).toBe(true);
    expect(r.reason_codes).toEqual(expect.arrayContaining(["importance.explicit_low_impact", "urgency.time_sensitive_consequence"]));
  });

  it("Reference 4: optional wallpapers, user confirms no deadline or impact -> Q4", () => {
    const r = classify(input({
      evidence: { explicit_low_impact: yes('"optional" (title)') },
      confirmations: { no_deadline: true, no_time_sensitive_consequence: true },
    }));
    expect(r.quadrant).toBe("Q4");
    expect(r.important).toBe(false);
    expect(r.urgent).toBe(false);
    expect(r.reason_codes).toContain("urgency.no_time_pressure_confirmed");
  });

  it("Reference 5: 'Study calculus' with no context -> clarification, then Q1-Q4 after the answer", () => {
    const before = classify(input());
    expect(before.state).toBe("needs_clarification");
    expect(before.quadrant).toBeNull();
    expect(before.important).toBeNull();
    expect(before.urgent).toBeNull();
    expect(before.questions.map((q) => q.id)).toEqual([
      "importance.goal_or_responsibility", "importance.consequence", "urgency.deadline",
    ]);
    // Insufficient context is not evidence of low priority:
    expect(before.quadrant).not.toBe("Q4");

    // After the user answers (links the course goal; confirms no deadline / no time pressure):
    const after = classify(input({
      task: { goal_id: GOAL_COURSE },
      confirmations: { no_deadline: true, no_time_sensitive_consequence: true },
    }));
    expect(after.state).toBe("classified");
    expect(after.quadrant).toBe("Q2");
  });

  it("Reference 6: important, due in five days, needs 180 min, only 120 free minutes -> Q1 with capacity warning", () => {
    const dueAt = "2026-12-12T10:00:00Z"; // NOW + 5 days
    const r = classify(input({
      task: { due_at: dueAt, duration_minutes: 180 },
      evidence: { critical_obligation: yes('"client report" (title)'), deadline_candidate: dueAt },
      availability: snapshot([
        { id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T07:00:00Z" },
        { id: "b0000000-0000-4000-8000-000000000002", owner_id: OWNER, version: 1, start_at: "2026-12-10T06:00:00Z", end_at: "2026-12-10T07:00:00Z" },
      ]),
    }));
    expect(r.quadrant).toBe("Q1");
    expect(r.urgent).toBe(true);
    expect(r.reason_codes).toContain("urgency.capacity_warning");
    expect(r.capacity).toEqual({ available_minutes: 120, duration_minutes: 180, availability_version: 3, insufficient: true });
    expect(r.explanation).toMatch(/only 120 free minutes .* 180-minute task/);
    expect(NOW.getTime()).toBeLessThan(Date.parse(dueAt));
  });
});
