/**
 * Regression tests for the Group B review of 526965f (DC-009 / SCRUM-15).
 * Each describe block reproduces one finding exactly as reported.
 */
import { describe, expect, it } from "vitest";
import { classifyEvidence } from "../../../apps/api/src/modules/classification/adapter.js";
import { clauseAround, deadlineRelation } from "../../../apps/api/src/modules/classification/relations.js";
import { goalSupport } from "../../../apps/api/src/modules/classification/support.js";
import type { AdapterResult, SuccessResult } from "../../../apps/api/src/modules/classification/types.js";
import { FakeProvider, testConfig } from "./fakeProvider.js";
import { aliceContext, GOAL_HEALTH, GOAL_LAUNCH, modelOut, NOW, task } from "./fixtures.js";

function success(r: AdapterResult): SuccessResult {
  if (r.status !== "ok" && r.status !== "needs_clarification") throw new Error(`unexpected ${r.status}`);
  return r;
}

const none = { value: "unknown" as const, quotes: [], reason: "" };
const health = aliceContext.goals.find((g) => g.id === GOAL_HEALTH)!;
const launch = aliceContext.goals.find((g) => g.id === GOAL_LAUNCH)!;

// ---------------------------------------------------------------------------
describe("Finding 2: unrelated goal evidence is rejected", () => {
  it("rejects 'Ask QA first' as evidence for 'Run a half marathon' (reported case)", async () => {
    const r = success(await classifyEvidence(
      {
        task: task(),
        context: aliceContext,
        now: NOW,
      },
      {
        provider: FakeProvider.returning(modelOut({
          goal_matches: [{ goal_id: GOAL_HEALTH, quote: "Ask QA first", rationale: "QA keeps you healthy" }],
        })),
        config: testConfig,
      },
    ));
    expect(r.trace.goalMatches).toEqual([]);
    expect(r.rejected).toContainEqual(expect.objectContaining({ field: "goal_matches", reason: "goal_not_supported" }));
  });

  it("a shared generic verb alone is not support ('Run the regression tests' vs 'Run a half marathon')", async () => {
    const r = success(await classifyEvidence(
      { task: task({ title: "Run the regression tests by Friday", notes: null }), context: aliceContext, now: NOW },
      {
        provider: FakeProvider.returning(modelOut({
          critical_obligation: none, date_mentions: [],
          goal_matches: [{ goal_id: GOAL_HEALTH, quote: "Run the regression tests", rationale: "running" }],
        })),
        config: testConfig,
      },
    ));
    expect(r.trace.goalMatches).toEqual([]);
    expect(r.rejected).toContainEqual(expect.objectContaining({ reason: "goal_not_supported" }));
  });

  it("still accepts a quote that is about the goal", async () => {
    const r = success(await classifyEvidence(
      { task: task({ title: "Follow the half marathon training plan", notes: null }), context: aliceContext, now: NOW },
      {
        provider: FakeProvider.returning(modelOut({
          critical_obligation: none, date_mentions: [],
          goal_matches: [{ goal_id: GOAL_HEALTH, quote: "half marathon training plan", rationale: "training" }],
        })),
        config: testConfig,
      },
    ));
    expect(r.trace.goalMatches.map((g) => g.goalId)).toEqual([GOAL_HEALTH]);
  });

  it("accepts the original supported match unchanged", async () => {
    const r = success(await classifyEvidence(
      { task: task(), context: aliceContext, now: NOW },
      { provider: FakeProvider.returning(modelOut()), config: testConfig },
    ));
    expect(r.trace.goalMatches.map((g) => g.goalId)).toEqual([GOAL_LAUNCH]);
  });

  it("goalSupport: plurals and verb forms align; unrelated words do not", () => {
    expect(goalSupport("Ask QA first", health).supported).toBe(false);
    expect(goalSupport("half marathons this spring", health)).toEqual({ supported: true, shared: ["half", "marathon"], reason: null });
    expect(goalSupport("launching the beta", launch).supported).toBe(true);
    expect(goalSupport("Ask QA first", launch).supported).toBe(false);
    expect(goalSupport("Read the contract", { id: "g", ownerId: "o", title: "Read more" }).supported).toBe(true);
    expect(goalSupport("jog in the park", health).supported).toBe(false); // conservative: synonyms are not guessed
  });
});

// ---------------------------------------------------------------------------
describe("Finding 3: a date tied to a different event is not the task deadline", () => {
  const withDates = (title: string, dates: { quote: string; kind: "deadline" | "start" | "scheduled" | "other" }[]) =>
    classifyEvidence(
      { task: task({ title, notes: null }), context: aliceContext, now: NOW },
      {
        provider: FakeProvider.returning(modelOut({ critical_obligation: none, goal_matches: [], date_mentions: dates })),
        config: testConfig,
      },
    ).then(success);

  it("'The office closes Friday, but send the build next week' (reported case)", async () => {
    const r = await withDates("The office closes Friday, but send the build next week", [
      { quote: "Friday", kind: "deadline" },
      { quote: "next week", kind: "deadline" },
    ]);
    expect(r.status).toBe("needs_clarification");
    expect(r.trace.deadline).toBeNull();
    const friday = r.questions.find((q) => q.evidence?.text === "Friday");
    expect(friday).toMatchObject({ kind: "unclear_deadline" });
    expect(friday!.text).toContain("The office closes Friday");
    expect(r.questions.find((q) => q.evidence?.text === "next week")).toMatchObject({ kind: "ambiguous_date" });
  });

  it("only the model saying 'Friday' (without 'next week') still does not make Friday the deadline", async () => {
    const r = await withDates("The office closes Friday, but send the build next week", [{ quote: "Friday", kind: "deadline" }]);
    expect(r.trace.deadline).toBeNull();
    expect(r.status).toBe("needs_clarification");
  });

  it("another subject wins even with a cue: 'The office closes by Friday'", async () => {
    const r = await withDates("Pick up the badge. The office closes by Friday", [{ quote: "by Friday", kind: "deadline" }]);
    expect(r.trace.deadline).toBeNull();
    expect(r.questions[0]).toMatchObject({ kind: "unclear_deadline" });
  });

  it("a date that belongs to an event noun needs a cue to be the deadline", async () => {
    const on = await withDates("Prepare slides for the meeting on Friday", [{ quote: "Friday", kind: "deadline" }]);
    expect(on.trace.deadline).toBeNull();
    expect(on.questions[0]).toMatchObject({ kind: "unclear_deadline" });

    const by = await withDates("Prepare slides for the meeting by Friday", [{ quote: "by Friday", kind: "deadline" }]);
    expect(by.trace.deadline).toMatchObject({ date: "2026-12-04" });
    expect(by.status).toBe("ok");
  });

  it("no deadline cue => ask instead of assuming", async () => {
    const r = await withDates("Pay the invoice Friday", [{ quote: "Friday", kind: "deadline" }]);
    expect(r.trace.deadline).toBeNull();
    expect(r.questions[0]).toMatchObject({ kind: "unclear_deadline", text: 'Is "Friday" the deadline for this task?' });
  });

  it.each([
    ["Submit the report by Friday", "Friday"],
    ["Submit the report by Friday", "by Friday"],
    ["Report due Friday", "Friday"],
    ["Friday deadline for the report", "Friday"],
    ["Renew the passport no later than 2026-12-20", "2026-12-20"],
  ])("clear cue => deadline: %s [%s]", async (title, quote) => {
    const r = await withDates(title, [{ quote, kind: "deadline" }]);
    expect(r.status).toBe("ok");
    expect(r.trace.deadline).not.toBeNull();
  });

  it("two different clear deadlines => ask which one applies", async () => {
    const r = await withDates("Send the draft by Friday and the final version by December 15", [
      { quote: "by Friday", kind: "deadline" },
      { quote: "by December 15", kind: "deadline" },
    ]);
    expect(r.trace.deadline).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ kind: "conflicting_deadlines" }));
  });

  it("a non-deadline mention is kept as context, never as the deadline", async () => {
    const r = await withDates("Start the draft tomorrow and submit it by Friday", [
      { quote: "tomorrow", kind: "start" },
      { quote: "by Friday", kind: "deadline" },
    ]);
    expect(r.trace.deadline).toMatchObject({ date: "2026-12-04" });
    expect(r.trace.otherDates).toEqual([expect.objectContaining({ kind: "start", date: "2026-12-03" })]);
  });

  it("clauseAround splits on commas and contrast words", () => {
    const t = "The office closes Friday, but send the build next week";
    const at = t.indexOf("Friday");
    expect(clauseAround(t, at, at + 6).text).toBe("The office closes Friday");
    const nw = t.indexOf("next week");
    expect(clauseAround(t, nw, nw + 9).text).toBe("send the build next week");
  });

  it("deadlineRelation classifies the reported sentence", () => {
    const t = task({ title: "The office closes Friday, but send the build next week", notes: null });
    const at = t.title.indexOf("Friday");
    expect(deadlineRelation(t, { field: "title", start: at, end: at + 6, text: "Friday" }).kind).toBe("other_event");
  });
});
