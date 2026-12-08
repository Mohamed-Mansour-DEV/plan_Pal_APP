/**
 * DC-010 rule tests: Execution Blueprint v1.0, Sections 4.3, 4.4, 4.5,
 * plus the DC-010 acceptance criteria.
 */
import { describe, expect, it } from "vitest";
import { classify, mapQuadrant, type PolicyInput } from "../../../packages/domain/classification/index.js";
import {
  emptyEvidence, endOfLocalDay, GOAL_CERT, GOAL_COURSE, goal, INACTIVE_GOAL, input, no, NOW, OWNER, snapshot, TASK_ID, workingHours, yes,
} from "./fixtures.js";

const TOMORROW = endOfLocalDay("2026-12-08");
const NEXT_MONTH = endOfLocalDay("2027-01-07");

// ---------------------------------------------------------------------------
describe("4.5 quadrant mapping", () => {
  it.each([
    [true, true, "Q1"], [true, false, "Q2"], [false, true, "Q3"], [false, false, "Q4"],
    [null, true, null], [null, false, null], [true, null, null], [false, null, null], [null, null, null],
  ] as const)("important=%s urgent=%s -> %s", (i, u, q) => {
    expect(mapQuadrant(i, u)).toBe(q);
  });
});

// ---------------------------------------------------------------------------
describe("Acceptance: unknown input never silently becomes Q4", () => {
  // Every combination of importance-side and urgency-side evidence.
  const importanceCases: Record<string, Partial<PolicyInput["evidence"]>> = {
    none: {},
    goal: { goal_matches: [goal(GOAL_COURSE, "course")] },
    critical: { critical_obligation: yes('"rent" (title)') },
    low: { explicit_low_impact: yes('"optional" (title)') },
    conflict: { goal_matches: [goal(GOAL_COURSE, "course")], explicit_low_impact: yes('"optional" (title)') },
    inactiveGoal: { goal_matches: [goal(INACTIVE_GOAL, "old goal")] },
    criticalFalse: { critical_obligation: no('"optional" (title)') },
  };
  const urgencyCases: Record<string, { evidence?: Partial<PolicyInput["evidence"]>; patch?: Partial<PolicyInput> }> = {
    none: {},
    near: { evidence: { deadline_candidate: TOMORROW } },
    farOk: { evidence: { deadline_candidate: NEXT_MONTH, duration_candidate_minutes: 60 } },
    noRush: { evidence: { time_sensitive_consequence: no('"no rush" (notes)') } },
    consequenceNoTime: { evidence: { time_sensitive_consequence: yes('"late fee" (notes)') } },
    noRushButNear: { evidence: { deadline_candidate: TOMORROW, time_sensitive_consequence: no('"no rush" (notes)') } },
    farNoAvailability: { evidence: { deadline_candidate: NEXT_MONTH }, patch: { availability: null } },
  };

  for (const [iName, iEv] of Object.entries(importanceCases)) {
    for (const [uName, u] of Object.entries(urgencyCases)) {
      it(`importance=${iName}, urgency=${uName}`, () => {
        const r = classify(input({ evidence: { ...emptyEvidence(), ...iEv, ...u.evidence }, ...u.patch }));
        if (r.important === null || r.urgent === null) {
          expect(r.quadrant).toBeNull();
          expect(r.state).toBe("needs_clarification");
          expect(r.questions.length).toBeGreaterThan(0);
        } else {
          expect(r.state).toBe("classified");
          expect(r.quadrant).toBe(mapQuadrant(r.important, r.urgent));
        }
        // Contradictions must never resolve silently.
        if (iName === "conflict") expect(r.important).toBeNull();
        if (uName === "noRushButNear") expect(r.urgent).toBeNull();
        if (uName === "consequenceNoTime" || uName === "farNoAvailability") expect(r.urgent).toBeNull();
        if (r.quadrant === "Q4") {
          // Q4 only from explicit low impact AND explicit/derived lack of time pressure.
          expect(r.reason_codes).toContain("importance.explicit_low_impact");
          expect(r.urgent).toBe(false);
        }
      });
    }
  }

  it("no evidence at all (deterministic-only mode) is never Q4", () => {
    const r = classify(input({ evidence: null }));
    expect(r.quadrant).toBeNull();
    expect(r.state).toBe("needs_clarification");
  });
});

// ---------------------------------------------------------------------------
describe("Acceptance: no user flag selection required", () => {
  it("classifies to each of Q1-Q4 from evidence alone, with no locks", () => {
    const results = [
      input({ evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } }),
      input({ evidence: { goal_matches: [goal(GOAL_COURSE, "c")], time_sensitive_consequence: no('"no rush" (notes)') } }),
      input({ evidence: { explicit_low_impact: yes('"optional" (t)'), deadline_candidate: TOMORROW } }),
      input({ evidence: { explicit_low_impact: yes('"optional" (t)'), time_sensitive_consequence: no('"whenever" (t)') } }),
    ].map((i) => {
      expect(i.locks.important_lock || i.locks.urgent_lock).toBe(false);
      return classify(i).quadrant;
    });
    expect(results).toEqual(["Q1", "Q2", "Q3", "Q4"]);
  });
});

// ---------------------------------------------------------------------------
describe("Acceptance: contradictory evidence asks clarification", () => {
  it("high impact + explicit low impact -> importance.conflict", () => {
    const r = classify(input({
      evidence: { critical_obligation: yes('"tax filing" (title)'), explicit_low_impact: yes('"optional" (notes)'), deadline_candidate: TOMORROW },
    }));
    expect(r.important).toBeNull();
    expect(r.quadrant).toBeNull();
    expect(r.reason_codes).toContain("importance.conflict");
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "importance.conflict" }));
  });

  it("'no rush' + due within 48h -> urgency.conflict", () => {
    const r = classify(input({
      evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW, time_sensitive_consequence: no('"no rush" (notes)') },
    }));
    expect(r.urgent).toBeNull();
    expect(r.quadrant).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.conflict" }));
  });

  it("task due date differs from the date in the text -> urgency.deadline_conflict", () => {
    const r = classify(input({
      task: { due_at: "2026-12-20T10:00:00Z" },
      evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW },
    }));
    expect(r.urgent).toBeNull();
    expect(r.reason_codes).toContain("urgency.deadline_conflict");
  });

  it("user confirmed 'no deadline' but the task has one -> clarification", () => {
    const r = classify(input({
      task: { due_at: TOMORROW },
      evidence: { goal_matches: [goal(GOAL_COURSE, "c")] },
      confirmations: { no_deadline: true, no_time_sensitive_consequence: true },
    }));
    expect(r.urgent).toBeNull();
    expect(r.reason_codes).toContain("urgency.conflict");
  });

  it("the same deadline in the field and the text is not a conflict", () => {
    const r = classify(input({ task: { due_at: TOMORROW }, evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } }));
    expect(r.quadrant).toBe("Q1");
  });

  it("same local day, different times (due 17:00, text 'by tomorrow' = 23:59) is not a conflict; the earlier time is used", () => {
    const due = "2026-12-08T14:00:00Z"; // Tue 17:00 Istanbul
    const r = classify(input({ task: { due_at: due }, evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } }));
    expect(r.quadrant).toBe("Q1");
    expect(r.effective_deadline).toBe(due);
    expect(r.reason_codes).not.toContain("urgency.deadline_conflict");
    expect(r.evidence_refs).toContain("task.due_at");
  });

  it("same local day where the text time is earlier -> the earlier text time is used", () => {
    const textTime = "2026-12-08T09:00:00Z"; // Tue 12:00 Istanbul
    const r = classify(input({ task: { due_at: TOMORROW }, evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: textTime } }));
    expect(r.effective_deadline).toBe(textTime);
    expect(r.evidence_refs).toContain("evidence.deadline_candidate");
  });

  it("the day boundary is the user's local day, not UTC", () => {
    // 2026-12-08T22:30Z is already Wed 9 Dec 01:30 in Istanbul; TOMORROW is Tue 8 Dec 23:59 Istanbul.
    const r = classify(input({ task: { due_at: "2026-12-08T22:30:00Z" }, evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } }));
    expect(r.reason_codes).toContain("urgency.deadline_conflict");
  });
});

// ---------------------------------------------------------------------------
describe("Acceptance: goal-linked far-deadline task becomes Q2", () => {
  it("via a validated DC-009 goal match", () => {
    const r = classify(input({ task: { duration_minutes: 120 }, evidence: { goal_matches: [goal(GOAL_CERT, "cert")], deadline_candidate: NEXT_MONTH } }));
    expect(r.quadrant).toBe("Q2");
  });
  it("via the user's explicit goal link on the task", () => {
    const r = classify(input({ task: { goal_id: GOAL_CERT, due_at: NEXT_MONTH, duration_minutes: 120 } }));
    expect(r.quadrant).toBe("Q2");
  });
  it("without a duration, when there is clearly enough time for any valid duration (> 480 min)", () => {
    const r = classify(input({ task: { goal_id: GOAL_CERT, due_at: NEXT_MONTH } }));
    expect(r.quadrant).toBe("Q2");
    expect(r.capacity!.duration_minutes).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe("4.3 importance rules", () => {
  it("rule 1: a locked importance wins over evidence", () => {
    const r = classify(input({
      locks: { important_lock: true, important: false },
      evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW },
    }));
    expect(r.important).toBe(false);
    expect(r.quadrant).toBe("Q3");
    expect(r.reason_codes).toContain("importance.locked");
  });

  it("rule 2: critical obligation alone makes it important", () => {
    expect(classify(input({ evidence: { critical_obligation: yes('"renew visa" (t)'), deadline_candidate: TOMORROW } })).important).toBe(true);
  });

  it("an inactive goal is not evidence", () => {
    const r = classify(input({ evidence: { goal_matches: [goal(INACTIVE_GOAL, "old")] } }));
    expect(r.important).toBeNull();
  });

  it("an explicit goal link to an inactive/foreign goal is ignored", () => {
    expect(classify(input({ task: { goal_id: INACTIVE_GOAL } })).important).toBeNull();
  });

  it("rule 4: unknown importance asks the two targeted questions", () => {
    const r = classify(input({ evidence: { deadline_candidate: TOMORROW } }));
    expect(r.urgent).toBe(true);
    expect(r.important).toBeNull();
    expect(r.questions.map((q) => q.question)).toEqual([
      "What goal or responsibility does this support?",
      "What happens if you do not do this?",
    ]);
  });

  it("importance is independent of urgency: moving the deadline never changes importance", () => {
    const base = { goal_matches: [goal(GOAL_COURSE, "c")] };
    const near = classify(input({ evidence: { ...base, deadline_candidate: TOMORROW } }));
    const far = classify(input({ evidence: { ...base, deadline_candidate: NEXT_MONTH } }));
    const none = classify(input({ evidence: base }));
    expect([near.important, far.important, none.important]).toEqual([true, true, true]);
    expect(near.importance).toEqual(far.importance);
  });
});

// ---------------------------------------------------------------------------
describe("4.4 urgency rules", () => {
  const important = { goal_matches: [goal(GOAL_COURSE, "c")] };

  it("rule 1: a locked urgency wins, with a warning when it conflicts with an approaching deadline", () => {
    const r = classify(input({ locks: { urgent_lock: true, urgent: false }, evidence: { ...important, deadline_candidate: TOMORROW } }));
    expect(r.urgent).toBe(false);
    expect(r.quadrant).toBe("Q2");
    expect(r.reason_codes).toEqual(expect.arrayContaining(["urgency.locked", "urgency.lock_conflicts_deadline"]));
    expect(r.explanation).toContain("Warning");
  });

  it("rule 2: an overdue deadline is urgent", () => {
    const r = classify(input({ task: { due_at: "2026-12-06T10:00:00Z" }, evidence: important }));
    expect(r.urgent).toBe(true);
    expect(r.reason_codes).toContain("urgency.deadline_passed");
  });

  it("rule 2: exactly at the 48h boundary is urgent; just after is not", () => {
    const at = new Date(NOW.getTime() + 48 * 3_600_000).toISOString();
    const after = new Date(NOW.getTime() + 48 * 3_600_000 + 60_000).toISOString();
    expect(classify(input({ task: { due_at: at, duration_minutes: 30 }, evidence: important })).urgent).toBe(true);
    expect(classify(input({ task: { due_at: after, duration_minutes: 30 }, evidence: important })).urgent).toBe(false);
  });

  it("the 48h window is configurable (24h makes a 30h deadline not urgent)", () => {
    const due = new Date(NOW.getTime() + 30 * 3_600_000).toISOString();
    const at48 = classify(input({ task: { due_at: due, duration_minutes: 30 }, evidence: important }));
    const at24 = classify(input({ task: { due_at: due, duration_minutes: 30 }, evidence: important, config: { urgency_window_hours: 24, policy_version: "t" } }));
    expect([at48.urgent, at24.urgent]).toEqual([true, false]);
    expect(at24.explanation).toContain("24 hours");
  });

  it("rule 3: available minutes == duration is still a capacity warning (<=)", () => {
    const r = classify(input({
      task: { due_at: "2026-12-12T10:00:00Z", duration_minutes: 60 },
      evidence: important,
      availability: snapshot([{ id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T07:00:00Z" }]),
    }));
    expect(r.urgent).toBe(true);
    expect(r.reason_codes).toContain("urgency.capacity_warning");
  });

  it("rule 3: other tasks' saved blocks reduce capacity; the task's own block does not", () => {
    const avail = snapshot([{ id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T10:00:00Z" }]); // 240 min
    const base = { task: { due_at: "2026-12-12T10:00:00Z", duration_minutes: 120 }, evidence: important, availability: avail };
    const free = classify(input(base));
    expect(free.capacity!.available_minutes).toBe(240);
    expect(free.urgent).toBe(false);

    const otherBlock = { id: "d0000000-0000-4000-8000-000000000001", task_id: "c0000000-0000-4000-8000-000000000999", start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T08:00:00Z" };
    const ownBlock = { id: "d0000000-0000-4000-8000-000000000002", task_id: TASK_ID, start_at: "2026-12-08T08:00:00Z", end_at: "2026-12-08T10:00:00Z" };
    const busy = classify(input({ ...base, reserved_blocks: [otherBlock, ownBlock] }));
    expect(busy.capacity!.available_minutes).toBe(120); // only the OTHER task's 120 min subtracted
    expect(busy.urgent).toBe(true);
    expect(busy.reason_codes).toContain("urgency.capacity_warning");
  });

  it("rule 3: availability that could not be loaded -> unknown + question (never assumed)", () => {
    const r = classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 60 }, evidence: important, availability: null }));
    expect(r.urgent).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.availability" }));
  });

  it("rule 3: missing duration asks only when it could change the answer", () => {
    const tight = snapshot([{ id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T08:00:00Z" }]); // 120 min
    const r = classify(input({ task: { due_at: NEXT_MONTH }, evidence: important, availability: tight }));
    expect(r.urgent).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.duration" }));

    const none = classify(input({ task: { due_at: NEXT_MONTH }, evidence: important, availability: snapshot([]) }));
    expect(none.urgent).toBe(true); // 0 free minutes: no valid duration (>=15) can fit
    expect(none.reason_codes).toContain("urgency.capacity_warning");
  });

  it("rule 3: the task's duration field takes precedence over the duration in the text", () => {
    const tight = snapshot([{ id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T08:00:00Z" }]); // 120
    const r = classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 60 }, evidence: { ...important, duration_candidate_minutes: 180 }, availability: tight }));
    expect(r.capacity!.duration_minutes).toBe(60);
    expect(r.urgent).toBe(false);
  });

  it("rule 4: a time-sensitive consequence without a time asks when", () => {
    const r = classify(input({ evidence: { ...important, time_sensitive_consequence: yes('"late fee" (notes)') } }));
    expect(r.urgent).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.consequence_timing" }));
  });

  it("rule 5: confirmed no deadline and no time-sensitive consequence -> not urgent", () => {
    const r = classify(input({ evidence: important, confirmations: { no_deadline: true, no_time_sensitive_consequence: true } }));
    expect(r.urgent).toBe(false);
    expect(r.quadrant).toBe("Q2");
  });

  it("rule 5: only one of the two confirmations is not enough", () => {
    expect(classify(input({ evidence: important, confirmations: { no_deadline: true } })).urgent).toBeNull();
    expect(classify(input({ evidence: important, confirmations: { no_time_sensitive_consequence: true } })).urgent).toBeNull();
  });

  it("rule 6: no timing information -> unknown; a deadline is never invented", () => {
    const r = classify(input({ evidence: important }));
    expect(r.urgent).toBeNull();
    expect(r.effective_deadline).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.deadline", question: "Is there a date by which this must be done?" }));
  });
});

// ---------------------------------------------------------------------------
describe("Determinism and output bounds", () => {
  it("same input -> identical output", () => {
    const i = input({ evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } });
    expect(classify(i)).toEqual(classify(i));
  });

  it("does not read the system clock (only the injected `now`)", () => {
    const later = classify(input({ now: new Date("2026-12-09T10:00:00Z"), evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } }));
    expect(later.reason_codes).toContain("urgency.deadline_passed");
  });

  it("explanation <= 2000 chars, reason codes unique and <= 100 chars", () => {
    const long = "x".repeat(3000);
    const r = classify(input({ evidence: { goal_matches: [goal(GOAL_COURSE, long)], critical_obligation: yes(long), deadline_candidate: TOMORROW } }));
    expect(r.explanation.length).toBeLessThanOrEqual(2000);
    expect(new Set(r.reason_codes).size).toBe(r.reason_codes.length);
    for (const c of r.reason_codes) expect(c.length).toBeLessThanOrEqual(100);
  });

  it("explanations state dates in the user's timezone", () => {
    const r = classify(input({ evidence: { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: TOMORROW } }));
    expect(r.explanation).toContain("Tue 8 Dec 2026, 23:59 (Europe/Istanbul)");
  });
});

// ---------------------------------------------------------------------------
// Review of PR #14: consequence timing is resolved independently of the
// deadline, and unresolved timing keeps urgency pending.
// ---------------------------------------------------------------------------
describe("Rule 4: consequence timing, independent of the deadline", () => {
  const LATE_FEE = yes('"late fee" (consequence)');
  const IN_5_DAYS = "2026-12-12T20:59:59Z";
  const base = { goal_matches: [goal(GOAL_COURSE, "c")], time_sensitive_consequence: LATE_FEE };

  it("consequence within 48h makes the task urgent even though its deadline is next month", () => {
    const r = classify(input({ task: { due_at: NEXT_MONTH }, evidence: base, consequence_times: [TOMORROW] }));
    expect(r.quadrant).toBe("Q1");
    expect(r.reason_codes).toContain("urgency.time_sensitive_consequence");
    expect(r.evidence_refs).toContain("evidence.consequence_time");
    expect(r.effective_deadline).toBe(NEXT_MONTH); // the consequence never becomes the deadline
  });

  it("consequence within 48h and no deadline -> urgent", () => {
    expect(classify(input({ evidence: base, consequence_times: [TOMORROW] })).urgent).toBe(true);
  });

  it("the earliest consequence time counts", () => {
    expect(classify(input({ task: { due_at: NEXT_MONTH }, evidence: base, consequence_times: [IN_5_DAYS, TOMORROW] })).urgent).toBe(true);
  });

  it("described consequence without a time + later deadline -> pending (could be sooner), never Q2", () => {
    const r = classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 60 }, evidence: base }));
    expect(r.urgent).toBeNull();
    expect(r.reason_codes).toContain("urgency.consequence_timing_unknown");
    expect(r.questions.map((q) => q.id)).toContain("urgency.consequence_timing");
  });

  it("described consequence without a time + deadline within 48h -> urgent by the deadline (nothing could change it)", () => {
    expect(classify(input({ task: { due_at: TOMORROW }, evidence: base })).quadrant).toBe("Q1");
  });

  it("consequence beyond 48h, earlier than the deadline -> capacity is checked before the consequence", () => {
    const tight = snapshot([{ id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 3, start_at: "2026-12-09T06:00:00Z", end_at: "2026-12-09T07:00:00Z" },
      ...workingHours(70, "2026-12-14")]);
    const r = classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 120 }, evidence: base, consequence_times: [IN_5_DAYS], availability: tight }));
    expect(r.urgent).toBe(true); // 60 free minutes before the fine, plenty before the deadline
    expect(r.reason_codes).toContain("urgency.capacity_warning");
    expect(r.capacity?.available_minutes).toBe(60);
  });

  it("consequence beyond 48h with enough time -> not urgent (consequence_beyond_window)", () => {
    const r = classify(input({ evidence: base, task: { duration_minutes: 60 }, consequence_times: [IN_5_DAYS] }));
    expect(r.quadrant).toBe("Q2");
    expect(r.reason_codes).toContain("urgency.consequence_beyond_window");
  });

  it("consequence times are ignored when no time-sensitive consequence was verified", () => {
    const r = classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 60 }, evidence: { goal_matches: [goal(GOAL_COURSE, "c")] }, consequence_times: [TOMORROW] }));
    expect(r.quadrant).toBe("Q2");
  });

  it("user confirmed 'no time-sensitive consequence' but one is described -> clarification", () => {
    const r = classify(input({ evidence: base, consequence_times: [TOMORROW], confirmations: { no_time_sensitive_consequence: true } }));
    expect(r.urgent).toBeNull();
    expect(r.questions.map((q) => q.id)).toContain("urgency.consequence_conflict");
  });

  it("locked 'not urgent' with a consequence within 48h -> lock wins, with a visible warning", () => {
    const r = classify(input({ evidence: base, consequence_times: [TOMORROW], locks: { urgent_lock: true, urgent: false } }));
    expect(r.urgent).toBe(false);
    expect(r.reason_codes).toContain("urgency.lock_conflicts_deadline");
    expect(r.urgency.explanation).toContain("the consequence you described");
  });
});

describe("Unresolved timing keeps urgency pending", () => {
  const Q0303 = { id: "evidence.ambiguous_date.0", question: 'Does "03/04" mean 3 April or 4 March?' };
  const ev = { goal_matches: [goal(GOAL_COURSE, "c")] };

  it("an unresolved date blocks even when the due date is tomorrow (it could be the real deadline)", () => {
    const r = classify(input({ task: { due_at: TOMORROW }, evidence: ev, timing_questions: [Q0303] }));
    expect(r.quadrant).toBeNull();
    expect(r.important).toBe(true);
    expect(r.reason_codes).toContain("urgency.timing_unresolved");
    expect(r.questions).toContainEqual({ ...Q0303, dimension: "urgency" });
    expect(r.explanation).toContain("03/04");
  });

  it("an unresolved date blocks a far deadline too", () => {
    expect(classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 60 }, evidence: ev, timing_questions: [Q0303] })).quadrant).toBeNull();
  });

  it("all pending reasons are asked together (deadline conflict + unresolved date)", () => {
    const r = classify(input({ task: { due_at: NEXT_MONTH }, evidence: { ...ev, deadline_candidate: TOMORROW }, timing_questions: [Q0303] }));
    expect(r.questions.map((q) => q.id)).toEqual(expect.arrayContaining(["urgency.deadline_conflict", Q0303.id]));
  });

  it("a locked urgency cannot be changed by an unresolved date -> classified", () => {
    expect(classify(input({ evidence: ev, timing_questions: [Q0303], locks: { urgent_lock: true, urgent: true } })).quadrant).toBe("Q1");
  });

  it("'no rush' counts only when timing evidence agrees", () => {
    const noRush = { ...ev, time_sensitive_consequence: no('"no rush" (title)') };
    expect(classify(input({ evidence: noRush })).quadrant).toBe("Q2");
    expect(classify(input({ evidence: noRush, timing_questions: [Q0303] })).quadrant).toBeNull();
    expect(classify(input({ task: { due_at: TOMORROW }, evidence: noRush })).quadrant).toBeNull();
    expect(classify(input({ task: { due_at: NEXT_MONTH, duration_minutes: 60 }, evidence: noRush })).quadrant).toBe("Q2");
  });
});

describe("Unresolved duration blocks only when it could change urgency", () => {
  const QDUR = { id: "evidence.unclear_duration.0", question: "How long will this take?" };
  const ev = { goal_matches: [goal(GOAL_COURSE, "c")], deadline_candidate: NEXT_MONTH, duration_candidate_minutes: 120 };
  const tight = snapshot([{ id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 3, start_at: "2026-12-09T06:00:00Z", end_at: "2026-12-09T08:00:00Z" }]);

  it("capacity used the duration from the text and DC-009 still asks about it -> pending", () => {
    const r = classify(input({ evidence: ev, availability: tight, duration_questions: [QDUR] }));
    expect(r.urgent).toBeNull();
    expect(r.reason_codes).toContain("urgency.duration_unresolved");
    expect(r.questions.map((q) => q.id)).toContain(QDUR.id);
  });

  it("the task's own duration field decides -> the text question cannot change it", () => {
    expect(classify(input({ task: { duration_minutes: 60 }, evidence: ev, availability: tight, duration_questions: [QDUR] })).quadrant).toBe("Q2");
  });

  it("more than 480 free minutes -> every valid duration fits, so the question cannot change it", () => {
    expect(classify(input({ evidence: ev, duration_questions: [QDUR] })).quadrant).toBe("Q2");
  });

  it("deadline within 48h -> duration irrelevant to urgency", () => {
    expect(classify(input({ evidence: { ...ev, deadline_candidate: TOMORROW }, duration_questions: [QDUR] })).quadrant).toBe("Q1");
  });
});
