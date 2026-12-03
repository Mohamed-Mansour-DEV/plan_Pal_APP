/**
 * Regression tests for the Group B follow-up on ab5f1fa (DC-009 / SCRUM-15).
 * Both findings are about NEGATION: the right words are present, but negated.
 * Each describe block starts with the exact case B reported.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyEvidence } from "../../../apps/api/src/modules/classification/adapter.js";
import { flagSupported } from "../../../apps/api/src/modules/classification/flags.js";
import { deadlineRelation } from "../../../apps/api/src/modules/classification/relations.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";
import type { AdapterResult, SuccessResult, TaskSnapshot } from "../../../apps/api/src/modules/classification/types.js";
import { FakeProvider, testConfig } from "./fakeProvider.js";
import { aliceContext, NOW, task } from "./fixtures.js";

// --- shared DC-002 Evidence validator ------------------------------------------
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

// --- helpers -------------------------------------------------------------------
const unknown = { value: "unknown" as const, quotes: [], reason: "" };
const empty: ModelOutput = {
  critical_obligation: unknown, explicit_low_impact: unknown, time_sensitive_consequence: unknown,
  goal_matches: [], date_mentions: [], duration_mentions: [], questions: [],
};

/** Controlled provider output, as in B's check. */
async function classify(t: Partial<TaskSnapshot>, out: Partial<ModelOutput>): Promise<SuccessResult> {
  const r: AdapterResult = await classifyEvidence(
    { task: task({ notes: "", ...t }), context: aliceContext, now: NOW },
    { provider: FakeProvider.returning({ ...empty, ...out }), config: testConfig },
  );
  if (r.status !== "ok" && r.status !== "needs_clarification") throw new Error(`unexpected ${r.status}`);
  expect(validateEvidence(r.evidence), JSON.stringify(validateEvidence.errors)).toBe(true);
  return r;
}

const relationOf = (title: string, quote: string) => {
  const at = title.indexOf(quote);
  return deadlineRelation(task({ title, notes: "" }), { field: "title", start: at, end: at + quote.length, text: quote }).kind;
};

// ---------------------------------------------------------------------------
describe("Follow-up 1: a negated action is not a deadline", () => {
  it("'Do not send the build by Friday' leaves the deadline unset and asks (reported case)", async () => {
    const r = await classify({ title: "Do not send the build by Friday" }, { date_mentions: [{ quote: "by Friday", kind: "deadline" }] });
    expect(r.evidence.deadline_candidate).toBeNull();
    expect(r.status).toBe("needs_clarification");
    expect(r.questions).toEqual([expect.objectContaining({ kind: "unclear_deadline", text: expect.stringContaining("not to do") })]);
    expect(r.evidence.ambiguities).toHaveLength(1);
  });

  it.each([
    "Don't send the build by Friday",
    "Don’t send the build by Friday", // typographic apostrophe
    "Never send the build by Friday",
    "You must not send the build by Friday",
    "No need to send the build by Friday",
  ])("negated: %s", async (title) => {
    const r = await classify({ title }, { date_mentions: [{ quote: "by Friday", kind: "deadline" }] });
    expect(r.evidence.deadline_candidate).toBeNull();
    expect(r.status).toBe("needs_clarification");
  });

  it.each([
    "Send the build by Friday",
    "Don't forget to send the build by Friday", // reminder, not a negation
    "Do not miss sending the build by Friday",
    "Send the build no later than Friday",
    "Send the build not later than Friday",
    "Do not panic, send the build by Friday", // negation is in another clause
  ])("still a deadline: %s", async (title) => {
    const quote = title.match(/(?:by|no later than|not later than) Friday/)![0];
    const r = await classify({ title }, { date_mentions: [{ quote, kind: "deadline" }] });
    expect(r.evidence.deadline_candidate).toBe("2026-12-04T20:59:59Z");
    expect(r.status).toBe("ok");
  });

  it("deadlineRelation reports the negation", () => {
    expect(relationOf("Do not send the build by Friday", "by Friday")).toBe("negated");
    expect(relationOf("Don't forget to send the build by Friday", "by Friday")).toBe("task_deadline");
  });
});

// ---------------------------------------------------------------------------
describe("Follow-up 2: evidence that says the task is optional cannot support critical_obligation = true", () => {
  it("'Picking wallpaper is not required' => critical_obligation is not true (reported case)", async () => {
    const r = await classify(
      { title: "Picking wallpaper is not required" },
      { critical_obligation: { value: "yes", quotes: ["Picking wallpaper is not required"], reason: "required" } },
    );
    expect(r.evidence.critical_obligation).toEqual({ value: null, evidence: null });
    expect(r.rejected).toContainEqual(expect.objectContaining({ field: "critical_obligation", reason: "flag_not_supported" }));
  });

  it("the model quoting only 'required' is rejected too (the clause is checked, not just the quote)", async () => {
    const r = await classify(
      { title: "Picking wallpaper is not required" },
      { critical_obligation: { value: "yes", quotes: ["required"], reason: "required" } },
    );
    expect(r.evidence.critical_obligation.value).not.toBe(true);
  });

  it.each([
    "Picking wallpaper isn't mandatory",
    "Picking wallpaper is optional",
    "Picking wallpaper is not necessary",
    "Picking wallpaper is nice to have",
  ])("not an obligation: %s", async (title) => {
    const r = await classify({ title }, { critical_obligation: { value: "yes", quotes: [title], reason: "" } });
    expect(r.evidence.critical_obligation).toEqual({ value: null, evidence: null });
  });

  it("the same evidence DOES support the opposite claims", async () => {
    const r = await classify(
      { title: "Picking wallpaper is not required" },
      {
        critical_obligation: { value: "no", quotes: ["Picking wallpaper is not required"], reason: "" },
        explicit_low_impact: { value: "yes", quotes: ["Picking wallpaper is not required"], reason: "" },
      },
    );
    expect(r.evidence.critical_obligation).toEqual({ value: false, evidence: '"Picking wallpaper is not required" (title)' });
    expect(r.evidence.explicit_low_impact).toEqual({ value: true, evidence: '"Picking wallpaper is not required" (title)' });
  });

  it("negation applies to the other flags as well", async () => {
    const r = await classify(
      { title: "Return the library book, no late fee", notes: "It's not optional" },
      {
        time_sensitive_consequence: { value: "yes", quotes: ["no late fee"], reason: "" },
        explicit_low_impact: { value: "yes", quotes: ["It's not optional"], reason: "" },
      },
    );
    expect(r.evidence.time_sensitive_consequence.value).toBeNull();
    expect(r.evidence.explicit_low_impact.value).toBeNull();
  });

  it.each([
    "Pay the electricity bill",
    "Don't forget to pay the electricity bill",
    "The landlord requires it before move-in",
  ])("real obligations still count: %s", async (title) => {
    const r = await classify({ title }, { critical_obligation: { value: "yes", quotes: [title], reason: "" } });
    expect(r.evidence.critical_obligation.value).toBe(true);
  });

  it("flagSupported ignores negated signal words and conflicting wording", () => {
    expect(flagSupported("critical_obligation", true, "Picking wallpaper is not required")).toBe(false);
    expect(flagSupported("critical_obligation", true, "Picking wallpaper isn't mandatory")).toBe(false);
    expect(flagSupported("critical_obligation", true, "Optional, but I must decide")).toBe(false); // conflicting => not supported
    expect(flagSupported("critical_obligation", false, "Picking wallpaper is not required")).toBe(true);
    expect(flagSupported("time_sensitive_consequence", true, "no late fee")).toBe(false);
    expect(flagSupported("time_sensitive_consequence", true, "late fee after the 5th")).toBe(true);
  });
});
