/**
 * Review finding 1: the adapter's evidence must validate against the shared
 * DC-002 contract (packages/contracts/schemas/contracts.schema.json#/$defs/Evidence).
 *
 * The schema file is loaded from the contracts package itself, so this test
 * fails as soon as DC-009 and DC-002 drift apart.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyEvidence } from "../../../apps/api/src/modules/classification/adapter.js";
import type { AdapterResult, SuccessResult } from "../../../apps/api/src/modules/classification/types.js";
import { FakeProvider, testConfig } from "./fakeProvider.js";
import { aliceContext, aliceSkippedContext, GOAL_LAUNCH, modelOut, NOW, task } from "./fixtures.js";

const schemaPath = join(__dirname, "../../../packages/contracts/schemas/contracts.schema.json");
const contracts = JSON.parse(readFileSync(schemaPath, "utf8")) as { $id: string };

// Load ajv v8 from apps/api (where DC-009 declares it). The repo root may also
// contain ajv v6 (an ESLint dependency), which has no draft-2020 support.
type Validator = ((data: unknown) => boolean) & { errors?: unknown };
interface AjvLike {
  addFormat(name: string, format: RegExp | boolean | ((s: string) => boolean)): unknown;
  addSchema(schema: object): unknown;
  getSchema(ref: string): Validator | undefined;
}
const apiRequire = createRequire(join(__dirname, "../../../apps/api/package.json"));
const { Ajv2020 } = apiRequire("ajv/dist/2020") as { Ajv2020: new (opts: object) => AjvLike };

const ajv = new Ajv2020({ allErrors: true, strict: false });
// Formats used by the contract; declared here so no extra dependency is needed.
ajv.addFormat("uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
ajv.addFormat("date-time", (s: string) => !Number.isNaN(Date.parse(s)));
ajv.addFormat("email", /^[^\s@]+@[^\s@]+$/);
ajv.addFormat("binary", true);
ajv.addSchema(contracts);
const validateEvidence = ajv.getSchema(`${contracts.$id}#/$defs/Evidence`)!;

function success(r: AdapterResult): SuccessResult {
  if (r.status !== "ok" && r.status !== "needs_clarification") throw new Error(`unexpected ${r.status}`);
  return r;
}

function expectValid(evidence: unknown) {
  const ok = validateEvidence(evidence);
  expect(ok, JSON.stringify(validateEvidence.errors, null, 2)).toBe(true);
}

const run = (...args: Parameters<typeof modelOut>) =>
  classifyEvidence({ task: task(), context: aliceContext, now: NOW }, { provider: FakeProvider.returning(modelOut(...args)), config: testConfig }).then(success);

describe("Finding 1: evidence matches the DC-002 Evidence contract", () => {
  it("a normal result validates against the shared schema", async () => {
    const r = await run();
    expectValid(r.evidence);
    expect(Object.keys(r.evidence).sort()).toEqual([
      "ambiguities", "critical_obligation", "deadline_candidate", "duration_candidate_minutes",
      "explicit_low_impact", "goal_matches", "time_sensitive_consequence",
    ]);
  });

  it("carries the verified values in contract form", async () => {
    const r = await run();
    expect(r.evidence.goal_matches).toEqual([{ goal_id: GOAL_LAUNCH, reason: expect.stringContaining('"mobile app beta launch"') }]);
    expect(r.evidence.critical_obligation).toEqual({ value: true, evidence: expect.stringContaining("Needed for the mobile app beta launch") });
    expect(r.evidence.explicit_low_impact).toEqual({ value: null, evidence: null }); // "no" without supporting words => unknown
    expect(r.evidence.time_sensitive_consequence).toEqual({ value: null, evidence: null });
    // "by Friday" in Europe/Istanbul = Fri 4 Dec 2026, end of day 23:59:59 local = 20:59:59Z
    expect(r.evidence.deadline_candidate).toBe("2026-12-04T20:59:59Z");
    expect(r.evidence.duration_candidate_minutes).toBe(120);
    expect(r.evidence.ambiguities).toEqual([]);
  });

  it("has no quadrant, importance or urgency: those belong to DC-010", async () => {
    const r = await run();
    for (const k of ["quadrant", "important", "urgent", "importance", "urgency"]) expect(r.evidence).not.toHaveProperty(k);
  });

  it("an explicit time becomes that instant in UTC", async () => {
    const r = success(await classifyEvidence(
      { task: task({ title: "Call the bank by tomorrow at 5pm", notes: "" }), context: aliceContext, now: NOW },
      { provider: FakeProvider.returning(modelOut({ goal_matches: [], critical_obligation: { value: "unknown", quotes: [], reason: "" }, date_mentions: [{ quote: "by tomorrow at 5pm", kind: "deadline" }], duration_mentions: [] })), config: testConfig },
    ));
    expect(r.evidence.deadline_candidate).toBe("2026-12-03T14:00:00Z");
    expectValid(r.evidence);
  });

  it("clarification results validate and list the questions as ambiguities", async () => {
    const r = success(await classifyEvidence(
      { task: task({ title: "The office closes Friday, but send the build next week", notes: "" }), context: aliceContext, now: NOW },
      { provider: FakeProvider.returning(modelOut({ goal_matches: [], critical_obligation: { value: "unknown", quotes: [], reason: "" }, date_mentions: [{ quote: "Friday", kind: "deadline" }, { quote: "next week", kind: "deadline" }], duration_mentions: [] })), config: testConfig },
    ));
    expect(r.status).toBe("needs_clarification");
    expect(r.evidence.deadline_candidate).toBeNull();
    expect(r.evidence.ambiguities.length).toBe(2);
    expectValid(r.evidence);
  });

  it("an unsupported 'yes' becomes null, never true without evidence", async () => {
    const r = await run({ critical_obligation: { value: "yes", quotes: ["this will get me fired"], reason: "made up" } });
    expect(r.evidence.critical_obligation).toEqual({ value: null, evidence: null });
    expectValid(r.evidence);
  });

  it("skipped context validates with no goal matches", async () => {
    const r = success(await classifyEvidence(
      { task: task(), context: aliceSkippedContext, now: NOW },
      { provider: FakeProvider.returning(modelOut()), config: testConfig },
    ));
    expect(r.evidence.goal_matches).toEqual([]);
    expectValid(r.evidence);
  });

  it("never returns more than the contract's 5 goal matches", async () => {
    const goals = Array.from({ length: 7 }, (_, i) => ({
      id: `00000000-0000-4000-8000-00000000010${i}`, ownerId: aliceContext.ownerId, title: `Mobile app beta ${i}`, description: null,
    }));
    const r = success(await classifyEvidence(
      { task: task(), context: { ...aliceContext, goals }, now: NOW },
      { provider: FakeProvider.returning(modelOut({ goal_matches: goals.map((g) => ({ goal_id: g.id, quote: "mobile app beta", rationale: "beta" })) })), config: testConfig },
    ));
    expect(r.evidence.goal_matches).toHaveLength(5);
    expect(r.rejected).toContainEqual(expect.objectContaining({ field: "goal_matches", reason: "limit_exceeded" }));
    expectValid(r.evidence);
  });

  it("an out-of-range duration is not passed on; it becomes an ambiguity", async () => {
    const r = success(await classifyEvidence(
      { task: task({ title: "Reply to Ali, takes 5 minutes", notes: "" }), context: aliceContext, now: NOW },
      { provider: FakeProvider.returning(modelOut({ goal_matches: [], critical_obligation: { value: "unknown", quotes: [], reason: "" }, date_mentions: [], duration_mentions: [{ quote: "5 minutes" }] })), config: testConfig },
    ));
    expect(r.evidence.duration_candidate_minutes).toBeNull();
    expect(r.evidence.ambiguities.join(" ")).toContain("5 minutes");
    expectValid(r.evidence);
  });
});

describe("DC-002 Task.consequence is citable evidence", () => {
  it("a quote from the consequence field supports time_sensitive_consequence", async () => {
    const r = success(await classifyEvidence(
      { task: task({ title: "Pay rent", notes: "", consequence: "Late fee after the 5th" }), context: aliceContext, now: NOW },
      {
        provider: FakeProvider.returning(modelOut({
          goal_matches: [], date_mentions: [], duration_mentions: [],
          critical_obligation: { value: "unknown", quotes: [], reason: "" },
          time_sensitive_consequence: { value: "yes", quotes: ["Late fee after the 5th"], reason: "late fee" },
        })),
        config: testConfig,
      },
    ));
    expect(r.evidence.time_sensitive_consequence).toEqual({ value: true, evidence: '"Late fee after the 5th" (consequence)' });
    expect(r.trace.flags.time_sensitive_consequence.evidence[0]!.field).toBe("consequence");
    expectValid(r.evidence);
  });
});
