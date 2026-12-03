import { describe, expect, it } from "vitest";
import { contextFromProfile, taskFromContract } from "../../../apps/api/src/modules/classification/contract.js";
import { localToUtc } from "../../../apps/api/src/modules/classification/dates.js";
import { resolveDuration } from "../../../apps/api/src/modules/classification/durations.js";

describe("resolveDuration (duration_candidate_minutes, DC-002 range 15..480)", () => {
  it.each([
    ["about 2 hours", 120],
    ["2h", 120],
    ["30 min", 30],
    ["45 minutes", 45],
    ["1.5 hours", 90],
    ["1 hour 30 minutes", 90],
    ["1h 30m", 90],
    ["half an hour", 30],
    ["an hour and a half", 90],
    ["an hour", 60],
    ["8 hours", 480],
  ])("%s -> %i", (phrase, minutes) => {
    expect(resolveDuration(phrase)).toEqual({ kind: "resolved", minutes });
  });

  it.each(["5 minutes", "10 hours", "2-3 hours", "a while", "a couple of hours"])("%s -> question", (phrase) => {
    const r = resolveDuration(phrase);
    expect(r.kind).toBe("question");
  });
});

describe("localToUtc (deadline_candidate is a UTC instant)", () => {
  it("date only = end of that local day", () => {
    expect(localToUtc("2026-12-04", null, "Europe/Istanbul")).toBe("2026-12-04T20:59:59Z");
    expect(localToUtc("2026-12-04", null, "UTC")).toBe("2026-12-04T23:59:59Z");
  });
  it("explicit time", () => {
    expect(localToUtc("2026-12-03", "17:00", "Europe/Istanbul")).toBe("2026-12-03T14:00:00Z");
  });
  it("respects daylight saving time", () => {
    expect(localToUtc("2027-01-15", "09:00", "America/New_York")).toBe("2027-01-15T14:00:00Z"); // EST, UTC-5
    expect(localToUtc("2027-07-15", "09:00", "America/New_York")).toBe("2027-07-15T13:00:00Z"); // EDT, UTC-4
  });
  it("matches the contract's UTCInstant pattern", () => {
    expect(localToUtc("2026-12-04", "08:05", "Asia/Tokyo")).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });
});

describe("DC-002 inputs -> adapter snapshots", () => {
  const owner = "11111111-1111-4111-8111-111111111111";
  const profile = {
    owner_id: owner,
    timezone: "Europe/Istanbul",
    context_version: 3,
    goals: [
      { id: "a0000000-0000-4000-8000-000000000001", title: "Launch beta", description: "Ship to testers", active: true },
      { id: "a0000000-0000-4000-8000-000000000002", title: "Old goal", description: null, active: false },
    ],
    responsibilities: [{ id: "r0000000-0000-4000-8000-000000000001", title: "Team lead", description: null, active: true }],
  };

  it("keeps only active goals and owner-scopes them", () => {
    const ctx = contextFromProfile(profile);
    expect(ctx).toMatchObject({ ownerId: owner, version: 3, status: "provided", timezone: "Europe/Istanbul" });
    expect(ctx.goals).toEqual([{ id: "a0000000-0000-4000-8000-000000000001", ownerId: owner, title: "Launch beta", description: "Ship to testers" }]);
    expect(ctx.responsibilities).toEqual(["Team lead"]);
  });

  it("represents skipped context explicitly", () => {
    expect(contextFromProfile({ ...profile, goals: [], responsibilities: [] }).status).toBe("skipped");
  });

  it("maps a DC-002 Task, including the consequence field", () => {
    expect(taskFromContract({ id: "t", owner_id: owner, version: 2, title: "Pay rent", notes: "", consequence: "Late fee after the 5th" }))
      .toEqual({ id: "t", ownerId: owner, version: 2, title: "Pay rent", notes: "", consequence: "Late fee after the 5th" });
  });
});
