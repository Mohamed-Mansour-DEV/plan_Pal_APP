import { describe, expect, it } from "vitest";
import { availableMinutes, mergeRanges, subtractRanges } from "../../../packages/domain/classification/index.js";
import { OWNER, TASK_ID } from "./fixtures.js";

const iv = (start_at: string, end_at: string, n = 1) => ({ id: `b0000000-0000-4000-8000-00000000000${n}`, owner_id: OWNER, version: 1, start_at, end_at });
const blk = (start_at: string, end_at: string, task_id = "c0000000-0000-4000-8000-000000000999") => ({ id: "d0000000-0000-4000-8000-000000000001", task_id, start_at, end_at });

describe("capacity helpers", () => {
  it("mergeRanges joins overlapping and adjacent (half-open) ranges", () => {
    expect(mergeRanges([[5, 10], [0, 5], [12, 15], [14, 20]])).toEqual([[0, 10], [12, 20]]);
  });
  it("subtractRanges removes the middle, edges and whole ranges", () => {
    expect(subtractRanges([[0, 100]], [[20, 30], [90, 120]])).toEqual([[0, 20], [30, 90]]);
    expect(subtractRanges([[0, 10]], [[0, 10]])).toEqual([]);
  });
  it("clips availability to [now, deadline)", () => {
    const m = availableMinutes([iv("2026-12-08T06:00:00Z", "2026-12-08T14:00:00Z")], [], new Date("2026-12-08T10:00:00Z"), new Date("2026-12-08T12:00:00Z"), TASK_ID);
    expect(m).toBe(120);
  });
  it("adjacent availability windows count fully (half-open)", () => {
    const m = availableMinutes(
      [iv("2026-12-08T06:00:00Z", "2026-12-08T07:00:00Z", 1), iv("2026-12-08T07:00:00Z", "2026-12-08T08:00:00Z", 2)],
      [], new Date("2026-12-08T00:00:00Z"), new Date("2026-12-09T00:00:00Z"), TASK_ID,
    );
    expect(m).toBe(120);
  });
  it("blocks outside availability do not create negative time; overlapping blocks are counted once", () => {
    const m = availableMinutes(
      [iv("2026-12-08T06:00:00Z", "2026-12-08T08:00:00Z")],
      [blk("2026-12-08T05:00:00Z", "2026-12-08T06:30:00Z"), blk("2026-12-08T06:15:00Z", "2026-12-08T06:45:00Z"), blk("2026-12-08T20:00:00Z", "2026-12-08T21:00:00Z")],
      new Date("2026-12-08T00:00:00Z"), new Date("2026-12-09T00:00:00Z"), TASK_ID,
    );
    expect(m).toBe(75);
  });
  it("deadline in the past or equal to now -> 0", () => {
    expect(availableMinutes([iv("2026-12-08T06:00:00Z", "2026-12-08T08:00:00Z")], [], new Date("2026-12-09T00:00:00Z"), new Date("2026-12-08T00:00:00Z"), TASK_ID)).toBe(0);
  });
});
