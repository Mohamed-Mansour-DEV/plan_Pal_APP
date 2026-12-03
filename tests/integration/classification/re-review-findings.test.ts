/**
 * Regression tests for the Group B re-review of 3c3c164 (DC-009 / SCRUM-15).
 * Each describe block starts with the exact case B reported.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyEvidence } from "../../../apps/api/src/modules/classification/adapter.js";
import { flagSupported } from "../../../apps/api/src/modules/classification/flags.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";
import { goalSupport } from "../../../apps/api/src/modules/classification/support.js";
import type { AdapterResult, SuccessResult, TaskSnapshot } from "../../../apps/api/src/modules/classification/types.js";
import { FakeProvider, testConfig } from "./fakeProvider.js";
import { aliceContext, GOAL_HEALTH, NOW, task } from "./fixtures.js";

// --- shared DC-002 Evidence validator (same approach as contract.test.ts) ---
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
const validateEvidence = ajv.getSchema(`${contracts.$id}#/$defs/Evidence`)!;

// --- helpers ---------------------------------------------------------------
const unknown = { value: "unknown" as const, quotes: [], reason: "" };
const empty: ModelOutput = {
  critical_obligation: unknown, explicit_low_impact: unknown, time_sensitive_consequence: unknown,
  goal_matches: [], date_mentions: [], duration_mentions: [], questions: [],
};

async function classify(t: Partial<TaskSnapshot>, out: Partial<ModelOutput>): Promise<SuccessResult> {
  const r: AdapterResult = await classifyEvidence(
    { task: task({ notes: "", ...t }), context: aliceContext, now: NOW },
    { provider: FakeProvider.returning({ ...empty, ...out }), config: testConfig },
  );
  if (r.status !== "ok" && r.status !== "needs_clarification") throw new Error(`unexpected ${r.status}`);
  expect(validateEvidence(r.evidence), JSON.stringify(validateEvidence.errors)).toBe(true);
  return r;
}

const health = aliceContext.goals.find((g) => g.id === GOAL_HEALTH)!;

// ---------------------------------------------------------------------------
describe("Re-review 1: a shared word alone, or a contradicting clause, is not goal support", () => {
  it("rejects 'Cancel my marathon registration' for 'Run a half marathon' (reported case)", async () => {
    const r = await classify(
      { title: "Cancel my marathon registration" },
      { goal_matches: [{ goal_id: GOAL_HEALTH, quote: "Cancel my marathon registration", rationale: "about the marathon" }] },
    );
    expect(r.evidence.goal_matches).toEqual([]);
    expect(r.rejected).toContainEqual(expect.objectContaining({ field: "goal_matches", reason: expect.stringMatching(/goal_not_supported|goal_contradicted/) }));
  });

  it("rejects a contradicting clause even when the overlap is full: 'Cancel my half marathon registration'", async () => {
    const r = await classify(
      { title: "Cancel my half marathon registration" },
      { goal_matches: [{ goal_id: GOAL_HEALTH, quote: "half marathon registration", rationale: "about the half marathon" }] },
    );
    expect(r.evidence.goal_matches).toEqual([]);
    expect(r.rejected).toContainEqual(expect.objectContaining({ reason: "goal_contradicted" }));
  });

  it.each([
    "Stop training for the half marathon",
    "No longer doing the half marathon",
    "Withdraw from the half marathon",
    "Give up the half marathon plan",
    "I won't run the half marathon",
  ])("rejects contradiction: %s", async (title) => {
    const r = await classify({ title }, { goal_matches: [{ goal_id: GOAL_HEALTH, quote: "half marathon", rationale: "x" }] });
    expect(r.evidence.goal_matches).toEqual([]);
    expect(r.rejected).toContainEqual(expect.objectContaining({ reason: "goal_contradicted" }));
  });

  it("rejects a single shared word: 'Buy marathon shoes'", async () => {
    const r = await classify({ title: "Buy marathon shoes" }, { goal_matches: [{ goal_id: GOAL_HEALTH, quote: "marathon shoes", rationale: "x" }] });
    expect(r.evidence.goal_matches).toEqual([]);
    expect(r.rejected).toContainEqual(expect.objectContaining({ reason: "goal_not_supported" }));
  });

  it.each([
    ["Register for the half marathon", "Register for the half marathon"],
    ["Don't forget to register for the half marathon", "register for the half marathon"],
    ["Register for the half marathon, cancel the gym membership", "Register for the half marathon"], // contradiction is in another clause
  ])("still accepts real support: %s", async (title, quote) => {
    const r = await classify({ title }, { goal_matches: [{ goal_id: GOAL_HEALTH, quote, rationale: "x" }] });
    expect(r.evidence.goal_matches.map((g) => g.goal_id)).toEqual([GOAL_HEALTH]);
  });

  it("goalSupport reports why", () => {
    expect(goalSupport("Cancel my marathon registration", health).reason).toBe("insufficient_overlap");
    expect(goalSupport("half marathon registration", health, "Cancel my half marathon registration").reason).toBe("contradicted");
    expect(goalSupport("half marathon training", health)).toMatchObject({ supported: true, reason: null });
  });
});

// ---------------------------------------------------------------------------
describe("Re-review 2: another actor's date is a separate event, not the task deadline", () => {
  it("'The vendor must pay by Friday' is not the deadline for sending a build (reported case)", async () => {
    const r = await classify(
      { title: "Send the build to the vendor", notes: "The vendor must pay by Friday" },
      { date_mentions: [{ quote: "by Friday", kind: "deadline" }] },
    );
    expect(r.evidence.deadline_candidate).toBeNull();
    expect(r.status).toBe("needs_clarification");
    expect(r.questions[0]).toMatchObject({ kind: "unclear_deadline" });
    expect(r.questions[0]!.text).toContain("The vendor must pay by Friday");
    expect(r.trace.otherDates).toEqual([expect.objectContaining({ kind: "other", date: "2026-12-04" })]);
  });

  it("same sentence in the title: 'Send the build. The vendor must pay by Friday'", async () => {
    const r = await classify({ title: "Send the build. The vendor must pay by Friday" }, { date_mentions: [{ quote: "by Friday", kind: "deadline" }] });
    expect(r.evidence.deadline_candidate).toBeNull();
    expect(r.status).toBe("needs_clarification");
  });

  it.each([
    "John will review it by Friday",
    "Our client needs to sign by Friday",
    "The vendor pays by Friday",
    "The landlord is expected to reply by Friday",
  ])("other actor => no deadline, ask: %s", async (notes) => {
    const r = await classify({ title: "Send the build", notes }, { date_mentions: [{ quote: "by Friday", kind: "deadline" }] });
    expect(r.evidence.deadline_candidate).toBeNull();
    expect(r.questions).toContainEqual(expect.objectContaining({ kind: "unclear_deadline" }));
  });

  it.each([
    "Send the build by Friday",
    "I must send the build by Friday",
    "We need to ship the build by Friday",
    "You must send the build by Friday",
    "The build must be sent by Friday",
    "Please send the build by Friday",
  ])("the user's own deadline is still accepted: %s", async (title) => {
    const r = await classify({ title }, { date_mentions: [{ quote: "by Friday", kind: "deadline" }] });
    expect(r.evidence.deadline_candidate).toBe("2026-12-04T20:59:59Z");
    expect(r.status).toBe("ok");
  });

  it("with a clear task deadline, the vendor's date is context only (no question)", async () => {
    const r = await classify(
      { title: "Send the build by Monday", notes: "The vendor must pay by Friday" },
      { date_mentions: [{ quote: "by Monday", kind: "deadline" }, { quote: "by Friday", kind: "deadline" }] },
    );
    expect(r.evidence.deadline_candidate).toBe("2026-12-07T20:59:59Z");
    expect(r.status).toBe("ok");
    expect(r.trace.otherDates).toEqual([expect.objectContaining({ kind: "other", date: "2026-12-04" })]);
  });
});

// ---------------------------------------------------------------------------
describe("Re-review 3: a flag needs a quote that actually shows it", () => {
  it("'Pick a wallpaper' is not evidence of a critical obligation (reported case)", async () => {
    const r = await classify(
      { title: "Pick a wallpaper" },
      { critical_obligation: { value: "yes", quotes: ["Pick a wallpaper"], reason: "important" } },
    );
    expect(r.evidence.critical_obligation).toEqual({ value: null, evidence: null });
    expect(r.rejected).toContainEqual(expect.objectContaining({ field: "critical_obligation", reason: "flag_not_supported" }));
  });

  it("a quote that shows an obligation is still accepted", async () => {
    const r = await classify(
      { title: "Pay the electricity bill" },
      { critical_obligation: { value: "yes", quotes: ["Pay the electricity bill"], reason: "bill" } },
    );
    expect(r.evidence.critical_obligation).toEqual({ value: true, evidence: '"Pay the electricity bill" (title)' });
  });

  it("only the supporting quotes are kept", async () => {
    const r = await classify(
      { title: "Pick a wallpaper", notes: "The landlord requires it before move-in" },
      { critical_obligation: { value: "yes", quotes: ["Pick a wallpaper", "The landlord requires it"], reason: "landlord" } },
    );
    expect(r.evidence.critical_obligation).toEqual({ value: true, evidence: '"The landlord requires it" (notes)' });
  });

  it.each([
    ["explicit_low_impact", "Pick a wallpaper"],
    ["time_sensitive_consequence", "Pick a wallpaper"],
  ] as const)("%s: an unrelated quote leaves the flag unknown", async (flag, quote) => {
    const r = await classify({ title: "Pick a wallpaper" }, { [flag]: { value: "yes", quotes: [quote], reason: "" } });
    expect(r.evidence[flag]).toEqual({ value: null, evidence: null });
  });

  it.each([
    ["explicit_low_impact", "Pick a wallpaper if I have time", "if I have time"],
    ["time_sensitive_consequence", "Book the venue, the offer expires Friday", "the offer expires Friday"],
  ] as const)("%s: a supporting quote is accepted", async (flag, title, quote) => {
    const r = await classify({ title }, { [flag]: { value: "yes", quotes: [quote], reason: "" } });
    expect(r.evidence[flag].value).toBe(true);
  });

  it("'no' also needs supporting words; otherwise it stays unknown (never a silent Q4)", async () => {
    const plain = await classify({ title: "Pick a wallpaper" }, { critical_obligation: { value: "no", quotes: ["Pick a wallpaper"], reason: "" } });
    expect(plain.evidence.critical_obligation).toEqual({ value: null, evidence: null });

    const optional = await classify({ title: "Pick a wallpaper, totally optional" }, { critical_obligation: { value: "no", quotes: ["totally optional"], reason: "" } });
    expect(optional.evidence.critical_obligation).toEqual({ value: false, evidence: '"totally optional" (title)' });
  });

  it("flagSupported word lists", () => {
    expect(flagSupported("critical_obligation", true, "Pick a wallpaper")).toBe(false);
    expect(flagSupported("critical_obligation", true, "Renew the passport")).toBe(true);
    expect(flagSupported("explicit_low_impact", true, "nice to have")).toBe(true);
    expect(flagSupported("time_sensitive_consequence", true, "late fee after the 5th")).toBe(true);
    expect(flagSupported("time_sensitive_consequence", false, "no rush")).toBe(true);
  });
});
