/**
 * DC-011 pure rules: clarification answers, user statements in the policy,
 * and when time alone can change a classification. Fixed reference time.
 */
import { describe, expect, it } from "vitest";
import {
  classify, interpretAnswer, localToUtc, nextRefreshAt, parseDateAnswer, parseMinutes,
} from "../../../packages/domain/classification/index.js";
import { emptyEvidence, endOfLocalDay, GOAL_COURSE, goal, input, NOW, TZ, yes } from "./fixtures.js";

const goals = [
  { id: GOAL_COURSE, title: "Pass the course", active: true },
  { id: "a0000000-0000-4000-8000-000000000077", title: "Old hobby", active: false },
];
const ctx = { timezone: TZ, goals };
const answer = (id: string, text: string) => interpretAnswer(id, text, ctx);
const HOUR = 3_600_000;

describe("clarification answers", () => {
  it("goal question: active goal by id or exact title (any case); 'none'; inactive or unknown goals rejected", () => {
    expect(answer("importance.goal_or_responsibility", GOAL_COURSE)).toEqual({ ok: true, effect: { kind: "set_goal", goal_id: GOAL_COURSE } });
    expect(answer("importance.goal_or_responsibility", "  pass THE course ")).toEqual({ ok: true, effect: { kind: "set_goal", goal_id: GOAL_COURSE } });
    expect(answer("importance.goal_or_responsibility", "none")).toEqual({ ok: true, effect: { kind: "no_goal" } });
    expect(answer("importance.goal_or_responsibility", "Old hobby").ok).toBe(false);
    expect(answer("importance.goal_or_responsibility", "Pass").ok).toBe(false);
  });

  it("two active goals with the same title must be answered by id", () => {
    const dup = { timezone: TZ, goals: [{ id: "g1", title: "Study", active: true }, { id: "g2", title: "study", active: true }] };
    const r = interpretAnswer("importance.goal_or_responsibility", "Study", dup);
    expect(r).toEqual({ ok: false, message: expect.stringMatching(/goal's id/) });
  });

  it("importance and urgency statements", () => {
    expect(answer("importance.consequence", "Important")).toEqual({ ok: true, effect: { kind: "state_importance", value: true } });
    expect(answer("importance.conflict", "not important")).toEqual({ ok: true, effect: { kind: "state_importance", value: false } });
    expect(answer("urgency.conflict", "urgent")).toEqual({ ok: true, effect: { kind: "state_urgency", value: true } });
    expect(answer("urgency.consequence_conflict", "not urgent")).toEqual({ ok: true, effect: { kind: "state_urgency", value: false } });
    expect(answer("importance.consequence", "maybe").ok).toBe(false);
    expect(answer("urgency.conflict", "very").ok).toBe(false);
  });

  it("deadline question: date, local date-time, UTC instant, or 'none'", () => {
    expect(answer("urgency.deadline", "2026-12-10")).toEqual({ ok: true, effect: { kind: "set_deadline", due_at: endOfLocalDay("2026-12-10") } });
    expect(answer("urgency.deadline", "2026-12-10T09:30")).toEqual({ ok: true, effect: { kind: "set_deadline", due_at: "2026-12-10T06:30:00Z" } });
    expect(answer("urgency.deadline", "2026-12-10T09:30:00Z")).toEqual({ ok: true, effect: { kind: "set_deadline", due_at: "2026-12-10T09:30:00Z" } });
    expect(answer("urgency.deadline", "No deadline")).toEqual({ ok: true, effect: { kind: "no_deadline" } });
    expect(answer("urgency.deadline", "next Friday").ok).toBe(false);
    expect(answer("urgency.deadline", "2026-02-30").ok).toBe(false);
  });

  it("evidence date questions: a date replaces it, 'not a deadline' dismisses it", () => {
    expect(answer("evidence.unclear_deadline.0", "2026-12-11")).toEqual({ ok: true, effect: { kind: "set_deadline", due_at: endOfLocalDay("2026-12-11") } });
    expect(answer("evidence.ambiguous_date.2", "not a deadline")).toEqual({ ok: true, effect: { kind: "not_a_deadline" } });
    expect(answer("evidence.conflicting_deadlines.1", "none")).toEqual({ ok: true, effect: { kind: "not_a_deadline" } });
    expect(answer("urgency.deadline_conflict", "none").ok).toBe(false); // the conflict needs the real date
  });

  it("consequence timing and duration", () => {
    expect(answer("urgency.consequence_timing", "2026-12-09")).toEqual({ ok: true, effect: { kind: "set_consequence_time", at: endOfLocalDay("2026-12-09") } });
    expect(answer("evidence.consequence_date.0", "none")).toEqual({ ok: true, effect: { kind: "no_time_sensitive_consequence" } });
    expect(answer("urgency.duration", "90")).toEqual({ ok: true, effect: { kind: "set_duration", minutes: 90 } });
    expect(answer("evidence.unclear_duration.0", "1.5 hours")).toEqual({ ok: true, effect: { kind: "set_duration", minutes: 90 } });
  });

  it("availability and unknown questions cannot be answered here", () => {
    expect(answer("urgency.availability", "lots")).toEqual({ ok: false, message: expect.stringMatching(/available time in the planner/) });
    expect(answer("made.up", "yes").ok).toBe(false);
  });

  it.each([["15", 15], ["480", 480], ["2h", 120], ["45 min", 45], ["14", null], ["481", null], ["8.5 hours", null], ["0.1 h", null], ["ten", null]])(
    "parseMinutes(%s) = %s", (text, minutes) => expect(parseMinutes(text)).toBe(minutes));

  it("local times follow the user's time zone, including DST changes", () => {
    expect(localToUtc(2026, 7, 1, 9, 0, 0, "America/New_York")).toBe("2026-07-01T13:00:00Z"); // EDT
    expect(localToUtc(2026, 12, 1, 9, 0, 0, "America/New_York")).toBe("2026-12-01T14:00:00Z"); // EST
    expect(parseDateAnswer("2026-13-01", TZ)).toBeNull();
    expect(parseDateAnswer("2026-12-10T25:00", TZ)).toBeNull();
  });
});

describe("user statements in the policy", () => {
  it("a stated importance decides importance; it is evidence, not a lock", () => {
    const r = classify(input({ confirmations: { important: true } }));
    expect(r.important).toBe(true);
    expect(r.reason_codes).toContain("importance.user_answer");
    expect(r.explanation).toMatch(/You said this task is important/);
  });

  it("a lock still wins over a stated answer", () => {
    const r = classify(input({ confirmations: { important: true }, locks: { important_lock: true, important: false } }));
    expect(r.important).toBe(false);
    expect(r.reason_codes).not.toContain("importance.user_answer");
  });

  it("'not urgent' against a deadline inside the window is kept but warned about", () => {
    const r = classify(input({
      evidence: { goal_matches: [goal(GOAL_COURSE, "course")], deadline_candidate: endOfLocalDay("2026-12-08") },
      confirmations: { urgent: false },
    }));
    expect(r).toMatchObject({ urgent: false, quadrant: "Q2" });
    expect(r.reason_codes).toEqual(expect.arrayContaining(["urgency.user_answer", "urgency.answer_conflicts_deadline"]));
  });
});

describe("nextRefreshAt: when time alone can change the result", () => {
  const at = (iso: string | null) => (iso === null ? null : Date.parse(iso) - NOW.getTime());

  it("a deadline beyond the 48h window is re-checked when it enters the window", () => {
    const i = input({ evidence: { deadline_candidate: "2026-12-17T10:00:00Z", duration_candidate_minutes: 30 }, availability: null });
    expect(at(nextRefreshAt(i, classify(i)))).toBe(10 * 24 * HOUR - 48 * HOUR);
  });

  it("a deadline inside the window is re-checked when it passes", () => {
    const i = input({ evidence: { deadline_candidate: "2026-12-08T10:00:00Z" } });
    expect(at(nextRefreshAt(i, classify(i)))).toBe(24 * HOUR);
  });

  it("the capacity rule is re-checked within a day", () => {
    const i = input({ evidence: { deadline_candidate: "2026-12-11T14:00:00Z", duration_candidate_minutes: 60 } });
    const r = classify(i);
    expect(r.capacity).not.toBeNull();
    expect(at(nextRefreshAt(i, r))).toBe(24 * HOUR);
  });

  it("a time-sensitive consequence time counts as a bound", () => {
    const i = input({ evidence: { time_sensitive_consequence: yes('"late fee" (notes)') }, consequence_times: ["2026-12-20T10:00:00Z"], availability: null });
    expect(at(nextRefreshAt(i, classify(i)))).toBe(13 * 24 * HOUR - 48 * HOUR);
  });

  it("nothing time-based: null (no deadline, past deadline)", () => {
    expect(nextRefreshAt(input(), classify(input()))).toBeNull();
    const past = input({ evidence: { ...emptyEvidence(), deadline_candidate: "2026-12-01T10:00:00Z" } });
    expect(nextRefreshAt(past, classify(past))).toBeNull();
  });
});
