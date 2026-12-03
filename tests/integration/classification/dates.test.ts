import { describe, expect, it } from "vitest";
import { resolveDatePhrase } from "../../../apps/api/src/modules/classification/dates.js";
import { NOW } from "./fixtures.js";

const TZ = "Europe/Istanbul"; // NOW = Wed 2026-12-02 15:44 local

describe("resolveDatePhrase: resolved", () => {
  it.each([
    ["by Friday", "2026-12-04", null],
    ["Fri", "2026-12-04", null],
    ["this Wednesday", "2026-12-02", null],
    ["coming Wednesday", "2026-12-09", null],
    ["Monday", "2026-12-07", null],
    ["today", "2026-12-02", null],
    ["EOD", "2026-12-02", null],
    ["tomorrow", "2026-12-03", null],
    ["tomorrow at 5pm", "2026-12-03", "17:00"],
    ["tomorrow 09:30", "2026-12-03", "09:30"],
    ["by 5pm", "2026-12-02", "17:00"],
    ["at noon tomorrow", "2026-12-03", "12:00"],
    ["day after tomorrow", "2026-12-04", null],
    ["in 3 days", "2026-12-05", null],
    ["in three days", "2026-12-05", null],
    ["in 2 weeks", "2026-12-16", null],
    ["in a month", "2027-01-02", null],
    ["end of month", "2026-12-31", null],
    ["end of next month", "2027-01-31", null],
    ["2026-12-20", "2026-12-20", null],
    ["December 15", "2026-12-15", null],
    ["Dec 15th", "2026-12-15", null],
    ["15th of December 2027", "2027-12-15", null],
    ["on 5 Jan", "2027-01-05", null], // nearest occurrence is next year
    ["15/01", "2027-01-15", null], // 15 > 12 => day first
    ["01/15/2027", "2027-01-15", null], // 15 > 12 => month first
    ["12/12", "2026-12-12", null], // same either way
    ["the 15th", "2026-12-15", null],
  ])("%s -> %s %s", (phrase, date, time) => {
    expect(resolveDatePhrase(phrase, NOW, TZ)).toEqual({ kind: "resolved", date, time });
  });

  it("uses dateOrder for 03/04", () => {
    expect(resolveDatePhrase("03/04", NOW, TZ, "DMY")).toEqual({ kind: "resolved", date: "2027-04-03", time: null });
    expect(resolveDatePhrase("03/04", NOW, TZ, "MDY")).toEqual({ kind: "resolved", date: "2027-03-04", time: null });
  });
});

describe("resolveDatePhrase: questions (never guesses)", () => {
  it.each([
    "03/04",            // day/month order unknown
    "next Friday",      // this coming or the week after?
    "Wednesday",        // today is Wednesday
    "by 9am",           // already passed today
    "Nov 30",           // passed 2 days ago: overdue?
    "next week",
    "end of week",
    "soon",
    "31 Feb",
    "the 1st",          // passed this month
    "tomorrow at 25:00",
    "2026/12",
  ])("%s -> question", (phrase) => {
    const r = resolveDatePhrase(phrase, NOW, TZ);
    expect(r.kind).toBe("question");
    if (r.kind === "question") expect(r.question).toContain(phrase);
  });
});

describe("resolveDatePhrase: timezone", () => {
  // 2026-12-02 22:30 UTC is already Thu 3 Dec 01:30 in Istanbul, but still Wed 2 Dec 17:30 in New York.
  const late = new Date("2026-12-02T22:30:00Z");
  it("'tomorrow' depends on the user's timezone", () => {
    expect(resolveDatePhrase("tomorrow", late, "Europe/Istanbul")).toMatchObject({ date: "2026-12-04" });
    expect(resolveDatePhrase("tomorrow", late, "America/New_York")).toMatchObject({ date: "2026-12-03" });
  });
});
