/**
 * DC-010 service tests: DC-009 adapter (real, with scripted provider output)
 * -> DC-010 policy (real) -> persisted DC-002 Classification.
 * Availability uses MOCK data in the interface agreed with B (2026-12-07);
 * the real DC-014 integration test must run before DC-010 is closed.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyEvidence } from "../../../apps/api/src/modules/classification/adapter.js";
import {
  classifyTask, type Classification, type ClassificationServiceDeps, type ServiceTask, type StoredClassificationState,
} from "../../../apps/api/src/modules/classification/policy-service.js";
import type { ContractUserProfile } from "../../../apps/api/src/modules/classification/contract.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";
import type { AvailabilitySnapshot, ReservedBlock } from "../../../packages/domain/classification/index.js";
import { FakeProvider, testConfig } from "./fakeProvider.js";

// --- DC-002 Classification validator (shared contract file) -------------------
type Validator = ((data: unknown) => boolean) & { errors?: unknown };
interface AjvLike { addFormat(n: string, f: RegExp | boolean | ((s: string) => boolean)): unknown; addSchema(s: object): unknown; getSchema(r: string): Validator | undefined }
const apiRequire = createRequire(join(__dirname, "../../../apps/api/package.json"));
const { Ajv2020 } = apiRequire("ajv/dist/2020") as { Ajv2020: new (o: object) => AjvLike };
const contracts = JSON.parse(readFileSync(join(__dirname, "../../../packages/contracts/schemas/contracts.schema.json"), "utf8")) as { $id: string };
const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addFormat("uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
ajv.addFormat("date-time", (s: string) => !Number.isNaN(Date.parse(s)));
ajv.addFormat("email", /^[^\s@]+@[^\s@]+$/);
ajv.addFormat("binary", true);
ajv.addSchema(contracts);
const validateClassification = ajv.getSchema(`${contracts.$id}#/$defs/Classification`)!;
const expectValid = (c: Classification) => expect(validateClassification(c), JSON.stringify(validateClassification.errors)).toBe(true);

// --- fixtures -------------------------------------------------------------------
const NOW = new Date("2026-12-07T10:00:00Z"); // Mon 13:00 Istanbul
const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TASK = "c0000000-0000-4000-8000-000000000020";
const GOAL_COURSE = "a0000000-0000-4000-8000-000000000021";
const GOAL_CERT = "a0000000-0000-4000-8000-000000000022";

const profile: ContractUserProfile = {
  owner_id: OWNER,
  timezone: "Europe/Istanbul",
  context_version: 4,
  goals: [
    { id: GOAL_COURSE, title: "Pass the calculus course", description: null, active: true },
    { id: GOAL_CERT, title: "Earn the cloud certification", description: null, active: true },
  ],
  responsibilities: [],
};

const task = (p: Partial<ServiceTask> = {}): ServiceTask => ({
  id: TASK, owner_id: OWNER, version: 7, title: "Task", notes: "", consequence: null,
  duration_minutes: null, due_at: null, goal_id: null, status: "open", ...p,
});

const unknown = { value: "unknown" as const, quotes: [], reason: "" };
const model = (p: Partial<ModelOutput>): ModelOutput => ({
  critical_obligation: unknown, explicit_low_impact: unknown, time_sensitive_consequence: unknown,
  goal_matches: [], date_mentions: [], duration_mentions: [], questions: [], ...p,
});

/** Weekday working hours 09:00-17:00 Istanbul, clipped to the requested range. */
function mockAvailability(ownerId: string, fromUtc: string, toUtc: string): AvailabilitySnapshot {
  const intervals = [];
  for (let d = 0; d < 70; d++) {
    const day = new Date(Date.parse("2026-12-07T00:00:00Z") + d * 86_400_000);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const ymd = day.toISOString().slice(0, 10);
    const start = `${ymd}T06:00:00Z`;
    const end = `${ymd}T14:00:00Z`;
    if (Date.parse(end) <= Date.parse(fromUtc) || Date.parse(start) >= Date.parse(toUtc)) continue;
    intervals.push({ id: `b0000000-0000-4000-8000-${String(d).padStart(12, "0")}`, owner_id: ownerId, version: 1, start_at: start, end_at: end });
  }
  return { owner_id: ownerId, timezone: "Europe/Istanbul", version: 5, intervals };
}

interface Harness {
  deps: ClassificationServiceDeps;
  saved: { ownerId: string; classification: Classification; expectedTaskVersion: number; expectedAvailabilityVersion: number | null }[];
  availabilityCalls: [string, string, string][];
  providerCalls: () => number;
}

function harness(opts: {
  task?: ServiceTask | null;
  output?: ModelOutput | "timeout";
  state?: StoredClassificationState | null;
  availability?: (o: string, f: string, t: string) => Promise<AvailabilitySnapshot>;
  blocks?: ReservedBlock[];
  saveResult?: "saved" | "stale";
} = {}): Harness {
  const saved: Harness["saved"] = [];
  const availabilityCalls: Harness["availabilityCalls"] = [];
  const provider = opts.output === "timeout"
    ? new FakeProvider(() => ({ kind: "timeout" }))
    : FakeProvider.returning(opts.output ?? model({}));
  let providerCalls = 0;
  return {
    saved,
    availabilityCalls,
    providerCalls: () => providerCalls,
    deps: {
      loadTask: async () => (opts.task === undefined ? task() : opts.task),
      loadProfile: async () => profile,
      loadClassificationState: async () => opts.state ?? null,
      extractEvidence: (input) => { providerCalls++; return classifyEvidence(input, { provider, config: testConfig }); },
      getAvailabilitySnapshot: async (o, f, t) => {
        availabilityCalls.push([o, f, t]);
        return opts.availability ? opts.availability(o, f, t) : mockAvailability(o, f, t);
      },
      getReservedBlocks: async () => opts.blocks ?? [],
      saveClassification: async (ownerId, classification, expectedTaskVersion, expectedAvailabilityVersion) => {
        saved.push({ ownerId, classification, expectedTaskVersion, expectedAvailabilityVersion });
        return opts.saveResult ?? "saved";
      },
      now: () => NOW,
    },
  };
}

// ---------------------------------------------------------------------------
describe("DC-010 service: evidence -> policy -> persisted Classification", () => {
  it("Reference 1 end to end: assessed assignment due tomorrow for the course goal -> Q1, persisted", async () => {
    const title = "Submit the assessed calculus assignment by tomorrow, I need it to pass the calculus course";
    const h = harness({
      task: task({ title }),
      output: model({
        goal_matches: [{ goal_id: GOAL_COURSE, quote: "pass the calculus course", rationale: "Directly required to pass." }],
        critical_obligation: { value: "yes", quotes: ["I need it to pass the calculus course"], reason: "Required assessment." },
        date_mentions: [{ quote: "by tomorrow", kind: "deadline" }],
      }),
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    expect(r.outcome).toBe("classified");
    if (r.outcome !== "classified") throw new Error();
    expect(r.classification).toMatchObject({
      task_id: TASK, important: true, urgent: true, quadrant: "Q1", state: "classified", source: "evidence_policy",
      context_version: 4, model_id: "test-model", classified_at: "2026-12-07T10:00:00Z", stale: false,
      policy_version: "dc010-policy-1",
    });
    expect(r.classification.evidence!.deadline_candidate).toBe("2026-12-08T20:59:59Z");
    expect(r.classification.reason_codes).toEqual(expect.arrayContaining(["quadrant.Q1", "importance.goal_contribution", "urgency.deadline_within_window"]));
    expect(r.classification.explanation).toMatch(/^Q1 Do first\./);
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0]).toMatchObject({ ownerId: OWNER, expectedTaskVersion: 7, expectedAvailabilityVersion: null }); // within 48h: capacity not used
    expectValid(r.classification);
  });

  it("goal-linked far-deadline task -> Q2, using the agreed availability interface", async () => {
    const dueAt = "2027-01-07T20:59:59Z";
    const h = harness({ task: task({ title: "Study for the exam", goal_id: GOAL_CERT, due_at: dueAt, duration_minutes: 240 }) });
    const r = await classifyTask(h.deps, OWNER, TASK);
    expect(r.outcome).toBe("classified");
    if (r.outcome !== "classified") throw new Error();
    expect(r.classification.quadrant).toBe("Q2");
    expect(h.availabilityCalls).toEqual([[OWNER, "2026-12-07T10:00:00Z", dueAt]]);
    expect(r.classification.evidence_refs).toContain("availability.v5");
    // The result depends on availability v5, so the save is guarded by it.
    expect(h.saved[0]!.expectedAvailabilityVersion).toBe(5);
    expectValid(r.classification);
  });

  it("capacity warning from availability + other tasks' saved blocks -> Q1", async () => {
    const dueAt = "2026-12-12T10:00:00Z";
    const tight = async (o: string): Promise<AvailabilitySnapshot> => ({
      owner_id: o, timezone: "Europe/Istanbul", version: 2,
      intervals: [{ id: "b0000000-0000-4000-8000-000000000001", owner_id: o, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T09:00:00Z" }],
    });
    const h = harness({
      task: task({ title: "Write report", goal_id: GOAL_COURSE, due_at: dueAt, duration_minutes: 180 }),
      availability: tight,
      blocks: [{ id: "d0000000-0000-4000-8000-000000000001", task_id: "c0000000-0000-4000-8000-000000000999", start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T07:00:00Z" }],
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    if (r.outcome !== "classified") throw new Error(r.outcome);
    expect(r.classification.quadrant).toBe("Q1");
    expect(r.classification.reason_codes).toContain("urgency.capacity_warning");
    expect(r.policy!.capacity).toMatchObject({ available_minutes: 120, duration_minutes: 180, insufficient: true });
    expectValid(r.classification);
  });

  it("no context -> needs_clarification with targeted questions, never Q4", async () => {
    const h = harness({ task: task({ title: "Study calculus" }) });
    const r = await classifyTask(h.deps, OWNER, TASK);
    expect(r.outcome).toBe("needs_clarification");
    if (r.outcome !== "needs_clarification") throw new Error();
    expect(r.classification).toMatchObject({ quadrant: null, important: null, urgent: null, state: "needs_clarification", classified_at: null });
    expect(r.questions.map((q) => q.id)).toEqual(["importance.goal_or_responsibility", "importance.consequence", "urgency.deadline"]);
    expect(h.availabilityCalls).toHaveLength(0); // no deadline -> availability not needed
    expectValid(r.classification);
  });

  it("DC-009 timing questions (ambiguous date) keep urgency pending and are asked by the policy", async () => {
    const h = harness({
      task: task({ title: "Send the contract on 03/04", goal_id: GOAL_COURSE }),
      output: model({ date_mentions: [{ quote: "03/04", kind: "deadline" }] }),
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    if (r.outcome !== "needs_clarification") throw new Error(r.outcome);
    expect(r.questions).toContainEqual(expect.objectContaining({ dimension: "urgency", id: "evidence.ambiguous_date.0", question: expect.stringContaining("03/04") }));
    expect(r.classification.reason_codes).toContain("urgency.timing_unresolved");
    expect(r.classification.quadrant).toBeNull();
    expectValid(r.classification);
  });

  it("provider failure -> state failed, no quadrant, saved; never a default Q4", async () => {
    const h = harness({ task: task({ title: "Pay rent" }), output: "timeout" });
    const r = await classifyTask(h.deps, OWNER, TASK);
    expect(r.outcome).toBe("failed");
    if (r.outcome !== "failed") throw new Error();
    expect(r.classification).toMatchObject({ state: "failed", quadrant: null, important: null, urgent: null, evidence: null, classified_at: null });
    expect(r.classification.reason_codes).toEqual(["state.failed", "evidence.timeout"]);
    expect(h.saved).toHaveLength(1);
    expectValid(r.classification);
  });

  it("availability service failure -> urgency unknown with a question (no assumption)", async () => {
    const h = harness({
      task: task({ title: "Study", goal_id: GOAL_CERT, due_at: "2027-01-07T20:59:59Z", duration_minutes: 60 }),
      availability: async () => { throw new Error("DC-014 unavailable"); },
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    if (r.outcome !== "needs_clarification") throw new Error(r.outcome);
    expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.availability" }));
    expectValid(r.classification);
  });

  it("a snapshot belonging to another owner is ignored", async () => {
    const h = harness({
      task: task({ title: "Study", goal_id: GOAL_CERT, due_at: "2027-01-07T20:59:59Z", duration_minutes: 60 }),
      availability: async (_o, f, t) => mockAvailability(OTHER, f, t),
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    expect(r.outcome).toBe("needs_clarification");
  });

  it("locks are respected; both locked -> source manual, and no AI call is made", async () => {
    const h = harness({
      task: task({ title: "Anything", goal_id: GOAL_COURSE, due_at: "2026-12-08T20:59:59Z" }),
      state: {
        locks: { important_lock: true, important: false, urgent_lock: true, urgent: false },
        confirmations: { no_deadline: false, no_time_sensitive_consequence: false },
      },
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    if (r.outcome !== "classified") throw new Error(r.outcome);
    expect(r.classification).toMatchObject({
      quadrant: "Q4", source: "manual", important_lock: true, urgent_lock: true, model_id: null, evidence: null,
    });
    expect(r.classification.reason_codes).toContain("urgency.lock_conflicts_deadline");
    expect(h.providerCalls()).toBe(0);
    expect(h.availabilityCalls).toHaveLength(0);
    expectValid(r.classification);
  });

  it("one dimension locked -> the AI call still runs, the locked value wins", async () => {
    const h = harness({
      task: task({ title: "Study", goal_id: GOAL_COURSE }),
      state: {
        locks: { important_lock: false, important: null, urgent_lock: true, urgent: true },
        confirmations: { no_deadline: false, no_time_sensitive_consequence: false },
      },
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    if (r.outcome !== "classified") throw new Error(r.outcome);
    expect(r.classification).toMatchObject({ important: true, urgent: true, quadrant: "Q1", source: "evidence_policy" });
    expect(h.providerCalls()).toBe(1);
    expectValid(r.classification);
  });

  it("provider failure never erases a value the user locked", async () => {
    const h = harness({
      task: task({ title: "Pay rent" }),
      output: "timeout",
      state: {
        locks: { important_lock: true, important: true, urgent_lock: false, urgent: null },
        confirmations: { no_deadline: false, no_time_sensitive_consequence: false },
      },
    });
    const r = await classifyTask(h.deps, OWNER, TASK);
    if (r.outcome !== "failed") throw new Error(r.outcome);
    expect(r.classification).toMatchObject({ state: "failed", important: true, important_lock: true, urgent: null, quadrant: null });
    expectValid(r.classification);
  });

  it("a stale save (task edited meanwhile) is reported, not silently applied", async () => {
    const h = harness({ task: task({ title: "x", goal_id: GOAL_COURSE }), saveResult: "stale" });
    const r = await classifyTask(h.deps, OWNER, TASK);
    expect(r.outcome).toBe("stale");
  });

  it("another owner's task is not found and nothing is saved", async () => {
    const h = harness({ task: task({ owner_id: OTHER }) });
    expect(await classifyTask(h.deps, OWNER, TASK)).toEqual({ outcome: "not_found" });
    expect(h.saved).toHaveLength(0);
  });

  // --- Review of PR #14 (B, at c06d830): reproduced through the service ---------------
  describe("review PR #14: consequence timing and unresolved timing", () => {
    const LATER = "2026-12-14T20:59:59Z"; // next Monday, beyond 48h
    const lateFee = { value: "yes" as const, quotes: ["Late fee"], reason: "A fee applies if late." };

    it("a verified late fee TOMORROW is not ignored when the task's deadline is later (consequence field)", async () => {
      const h = harness({
        task: task({ title: "Pay the electricity bill", consequence: "Late fee if it is not paid tomorrow", due_at: LATER, goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: lateFee, date_mentions: [{ quote: "tomorrow", kind: "other" }] }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification).toMatchObject({ important: true, urgent: true, quadrant: "Q1" });
      expect(r.classification.reason_codes).toContain("urgency.time_sensitive_consequence");
      expect(r.classification.evidence_refs).toContain("evidence.consequence_time");
      expect(r.classification.explanation).toContain("even though the task itself is due");
      expectValid(r.classification);
    });

    it("a late fee tomorrow in the same sentence of the title also counts", async () => {
      const h = harness({
        task: task({ title: "Pay rent, late fee tomorrow", due_at: LATER, goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: { ...lateFee, quotes: ["late fee"] }, date_mentions: [{ quote: "tomorrow", kind: "other" }] }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q1");
    });

    it("a late fee with NO date and a later deadline stays pending (it could happen sooner); never Q2", async () => {
      const h = harness({
        task: task({ title: "Pay rent", consequence: "Late fee", due_at: LATER, goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: lateFee }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "needs_clarification") throw new Error(r.outcome);
      expect(r.classification).toMatchObject({ important: true, urgent: null, quadrant: null, state: "needs_clarification" });
      expect(r.classification.reason_codes).toContain("urgency.consequence_timing_unknown");
      expect(r.questions).toContainEqual(expect.objectContaining({ id: "urgency.consequence_timing" }));
      expectValid(r.classification);
    });

    it("a consequence date beyond 48h but before the deadline bounds the capacity check (availability fetched to the latest bound)", async () => {
      const h = harness({
        task: task({ title: "Renew the parking permit", consequence: "Fine in 5 days", due_at: "2027-01-07T20:59:59Z", goal_id: GOAL_COURSE, duration_minutes: 60 }),
        output: model({ time_sensitive_consequence: { ...lateFee, quotes: ["Fine"] }, date_mentions: [{ quote: "in 5 days", kind: "other" }] }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q2");
      expect(r.classification.reason_codes).toContain("urgency.consequence_beyond_window");
      expect(h.availabilityCalls[0]![2]).toBe("2027-01-07T20:59:59Z");
      expect(h.saved[0]!.expectedAvailabilityVersion).toBe(5);
    });

    it("a consequence date with NO due date: availability is fetched up to the consequence and capacity decides", async () => {
      const h = harness({
        task: task({ title: "Renew the parking permit", consequence: "Fine in 5 days", goal_id: GOAL_COURSE, duration_minutes: 60 }),
        output: model({ time_sensitive_consequence: { ...lateFee, quotes: ["Fine"] }, date_mentions: [{ quote: "in 5 days", kind: "other" }] }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q2");
      expect(r.classification.reason_codes).toContain("urgency.consequence_beyond_window");
      expect(h.availabilityCalls).toHaveLength(1);
      expect(h.availabilityCalls[0]![2]).toBe("2026-12-12T20:59:59Z");
    });

    it("'03/04' with a due date tomorrow: NOT saved as Q1 while asking; stays pending with the date question", async () => {
      const h = harness({
        task: task({ title: "Send the contract on 03/04", due_at: "2026-12-08T20:59:59Z", goal_id: GOAL_COURSE }),
        output: model({ date_mentions: [{ quote: "03/04", kind: "deadline" }] }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "needs_clarification") throw new Error(r.outcome);
      expect(r.classification).toMatchObject({ important: true, urgent: null, quadrant: null, state: "needs_clarification", classified_at: null });
      expect(h.saved[0]!.classification.quadrant).toBeNull();
      expect(r.questions.map((q) => q.id)).toContain("evidence.ambiguous_date.0");
      expect(r.follow_up_questions).toEqual([]);
      expectValid(r.classification);
    });

    it("a classified result never asks: non-timing DC-009 questions are follow-ups only", async () => {
      const h = harness({
        task: task({ title: "Submit the report", due_at: "2026-12-08T20:59:59Z", goal_id: GOAL_COURSE }),
        output: model({ questions: ["Which template should the report use?"] }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q1");
      expect(r.questions).toEqual([]);
      expect(r.follow_up_questions).toEqual([expect.objectContaining({ dimension: "evidence", question: "Which template should the report use?" })]);
    });

    it("a locked urgency cannot be changed by an unresolved date: classified, the date question is a follow-up", async () => {
      const h = harness({
        task: task({ title: "Send the contract on 03/04", goal_id: GOAL_COURSE }),
        output: model({ date_mentions: [{ quote: "03/04", kind: "deadline" }] }),
        state: {
          locks: { important_lock: false, important: null, urgent_lock: true, urgent: true },
          confirmations: { no_deadline: false, no_time_sensitive_consequence: false },
        },
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q1");
      expect(r.questions).toEqual([]);
      expect(r.follow_up_questions.map((q) => q.id)).toEqual(["evidence.ambiguous_date.0"]);
    });

    it("'no rush' counts only when timing evidence agrees", async () => {
      const noRush = { value: "no" as const, quotes: ["no rush"], reason: "No time pressure." };
      const agrees = await classifyTask(harness({
        task: task({ title: "Tidy the photo library, no rush", goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: noRush }),
      }).deps, OWNER, TASK);
      expect(agrees.outcome === "classified" && agrees.classification.quadrant).toBe("Q2");

      const contradicted = await classifyTask(harness({
        task: task({ title: "Tidy the photo library, no rush", due_at: "2026-12-08T20:59:59Z", goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: noRush }),
      }).deps, OWNER, TASK);
      expect(contradicted.outcome).toBe("needs_clarification");

      const unresolvedDate = await classifyTask(harness({
        task: task({ title: "Tidy the photo library by 03/04, no rush", goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: noRush, date_mentions: [{ quote: "03/04", kind: "deadline" }] }),
      }).deps, OWNER, TASK);
      expect(unresolvedDate.outcome).toBe("needs_clarification");
    });
  });

  // --- Review of PR #14, round 2 (B, at 7f7c8fc) ------------------------------------------
  describe("review PR #14 round 2: each date is tied to the actual consequence", () => {
    const LATER = "2026-12-14T20:59:59Z";
    const fee = (quotes: string[]) => ({ value: "yes" as const, quotes, reason: "A fee applies if late." });
    const SENTENCE = "The office closes tomorrow, and you should submit the course form to avoid a late fee.";

    it("'late fee tomorrow' is NOT missed when the provider omits the separate date entry -> Q1", async () => {
      const h = harness({
        task: task({ title: "Pay the electricity bill", consequence: "Late fee if it is not paid tomorrow", due_at: LATER, goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: fee(["Late fee"]) }), // no date_mentions at all
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification).toMatchObject({ urgent: true, quadrant: "Q1" });
      expect(r.classification.evidence_refs).toContain("evidence.consequence_time");
    });

    it("B's sentence ('office closes tomorrow ... to avoid a late fee') is NOT a false Q1: the fee has no time -> pending", async () => {
      for (const due_at of [null, LATER]) {
        for (const date_mentions of [[], [{ quote: "tomorrow", kind: "other" as const }]]) {
          const h = harness({
            task: task({ title: "Submit the course form", notes: SENTENCE, due_at, goal_id: GOAL_COURSE }),
            output: model({ time_sensitive_consequence: fee(["avoid a late fee"]), date_mentions }),
          });
          const r = await classifyTask(h.deps, OWNER, TASK);
          if (r.outcome !== "needs_clarification") throw new Error(`${r.outcome} (due_at=${due_at}, dates=${date_mentions.length})`);
          expect(r.classification.quadrant).toBeNull();
          expect(r.classification.reason_codes).toContain("urgency.consequence_timing_unknown");
          expect(r.questions.map((q) => q.id)).toContain("urgency.consequence_timing");
        }
      }
    });

    it("B's sentence with a real due date tomorrow is Q1 because of the DEADLINE, not the office's date", async () => {
      const h = harness({
        task: task({ title: "Submit the course form", notes: SENTENCE, due_at: "2026-12-08T20:59:59Z", goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: fee(["avoid a late fee"]) }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.reason_codes).toContain("urgency.deadline_within_window");
      expect(r.classification.evidence_refs).not.toContain("evidence.consequence_time");
    });

    it("an ambiguous date in the consequence clause ('late fee after 03/04') keeps urgency pending with that question", async () => {
      const h = harness({
        task: task({ title: "Pay the tuition, late fee after 03/04", due_at: LATER, goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: fee(["late fee"]) }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "needs_clarification") throw new Error(r.outcome);
      expect(r.questions).toContainEqual(expect.objectContaining({ id: "evidence.consequence_date.0", dimension: "urgency", question: expect.stringContaining("03/04") }));
      expect(r.classification.reason_codes).toContain("urgency.timing_unresolved");
    });
  });

  // --- Review of PR #14, round 3 (B, at f904f7d) ------------------------------------------
  describe("review PR #14 round 3: each date is tied to the event it describes", () => {
    const fee = { value: "yes" as const, quotes: ["late fee"], reason: "A fee applies if late." };
    const B_TEXT = "I received the invoice today and a late fee applies on December 18.";
    const run = (notes: string, date_mentions: ModelOutput["date_mentions"]) => {
      const h = harness({
        task: task({ title: "Pay the supplier invoice", notes, goal_id: GOAL_COURSE, duration_minutes: 30 }),
        output: model({ time_sensitive_consequence: fee, date_mentions }),
      });
      return classifyTask(h.deps, OWNER, TASK);
    };

    it("B's case: 'invoice today and a late fee on December 18' -> Q2 (today is not the fee date)", async () => {
      const r = await run(B_TEXT, [{ quote: "today", kind: "other" }, { quote: "December 18", kind: "other" }]);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q2");
      expect(r.classification.reason_codes).toContain("urgency.consequence_beyond_window");
      expect(r.classification.explanation).toContain("18 Dec 2026");
    });

    it("B's control: the same fixture with only the December 18 fee date -> the same Q2", async () => {
      const r = await run("A late fee applies on December 18.", [{ quote: "December 18", kind: "other" }]);
      if (r.outcome !== "classified") throw new Error(r.outcome);
      expect(r.classification.quadrant).toBe("Q2");
    });

    it("unclear relationship ('Pay rent tomorrow and avoid the late fee') -> asks for clarification, never guesses", async () => {
      const h = harness({
        task: task({ title: "Pay rent tomorrow and avoid the late fee", goal_id: GOAL_COURSE }),
        output: model({ time_sensitive_consequence: fee }),
      });
      const r = await classifyTask(h.deps, OWNER, TASK);
      if (r.outcome !== "needs_clarification") throw new Error(r.outcome);
      expect(r.questions.map((q) => q.id)).toContain("urgency.consequence_timing");
    });
  });
});