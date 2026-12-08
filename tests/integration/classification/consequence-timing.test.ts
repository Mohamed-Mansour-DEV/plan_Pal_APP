/**
 * Review of PR #14, round 2 (B, at 7f7c8fc): a date is the consequence's time
 * only when it belongs to the consequence itself.
 *
 * Each case runs the real DC-009 adapter (scripted provider output) to get the
 * verified trace, then `consequenceTiming`. Times are UTC; the user is in
 * Europe/Istanbul (UTC+3), so "end of local day" is 20:59:59Z.
 */
import { describe, expect, it } from "vitest";
import { classifyEvidence } from "../../../apps/api/src/modules/classification/adapter.js";
import { consequenceTiming } from "../../../apps/api/src/modules/classification/consequence-timing.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";
import type { TaskSnapshot } from "../../../apps/api/src/modules/classification/types.js";
import { FakeProvider, testConfig } from "./fakeProvider.js";
import { aliceContext, NOW, task } from "./fixtures.js";

// NOW = Wed 2 Dec 2026, 15:44 Istanbul.
const TODAY = "2026-12-02T20:59:59Z";
const TOMORROW = "2026-12-03T20:59:59Z";
const FRIDAY = "2026-12-04T20:59:59Z";

const unknown = { value: "unknown" as const, quotes: [], reason: "" };
const out = (quotes: string[], date_mentions: ModelOutput["date_mentions"] = []): ModelOutput => ({
  critical_obligation: unknown, explicit_low_impact: unknown,
  time_sensitive_consequence: { value: "yes", quotes, reason: "A time-sensitive consequence." },
  goal_matches: [], date_mentions, duration_mentions: [], questions: [],
});

async function timing(t: Partial<TaskSnapshot>, model: ModelOutput, dateOrder?: "DMY" | "MDY") {
  const snapshot = task({ notes: null, consequence: null, ...t });
  const r = await classifyEvidence({ task: snapshot, context: { ...aliceContext, ...(dateOrder ? { dateOrder } : {}) }, now: NOW },
    { provider: FakeProvider.returning(model), config: testConfig });
  if (!("trace" in r)) throw new Error(r.status);
  expect(r.trace.flags.time_sensitive_consequence.value).toBe(true); // the consequence itself is verified
  return consequenceTiming(snapshot, r.trace, NOW, aliceContext.timezone, dateOrder);
}

describe("Case 1: 'late fee tomorrow' is found even when the provider omits the separate date entry", () => {
  it("in the consequence field, provider lists NO date", async () => {
    expect(await timing({ title: "Pay the electricity bill", consequence: "Late fee if it is not paid tomorrow" }, out(["Late fee"])))
      .toEqual({ times: [TOMORROW], questions: [] });
  });

  it("in the title, provider quotes only 'late fee' and lists NO date", async () => {
    expect((await timing({ title: "Pay rent, late fee tomorrow" }, out(["late fee"]))).times).toEqual([TOMORROW]);
  });

  it("the date inside the quote itself ('late fee tomorrow')", async () => {
    expect((await timing({ title: "Pay rent, late fee tomorrow" }, out(["late fee tomorrow"]))).times).toEqual([TOMORROW]);
  });

  it("the consequence as subject: 'a late fee applies from Friday'", async () => {
    expect((await timing({ title: "Pay the gym membership", notes: "A late fee applies from Friday." }, out(["late fee"]))).times).toEqual([FRIDAY]);
  });

  it("other phrasings DC-009 resolves: 'tonight', 'in 3 days', 'December 10', '2026-12-10', with a time", async () => {
    expect((await timing({ title: "Use the coupon, it expires tonight" }, out(["expires"]))).times).toEqual([TODAY]);
    expect((await timing({ title: "Return the books or pay a fine in 3 days" }, out(["fine"]))).times).toEqual(["2026-12-05T20:59:59Z"]);
    expect((await timing({ title: "Renew the permit, penalty from December 10" }, out(["penalty"]))).times).toEqual(["2026-12-10T20:59:59Z"]);
    expect((await timing({ title: "Renew the permit, penalty from 2026-12-10" }, out(["penalty"]))).times).toEqual(["2026-12-10T20:59:59Z"]);
    expect((await timing({ title: "Pay the bill, late fee tomorrow at 5pm" }, out(["late fee"]))).times).toEqual(["2026-12-03T14:00:00Z"]);
  });

  it("'Submit by Friday or pay a late fee' ties the fee to Friday (same clause)", async () => {
    expect((await timing({ title: "Submit the form by Friday or pay a late fee" }, out(["late fee"]), )).times).toEqual([FRIDAY]);
  });
});

describe("Case 2: a nearby but unrelated date never becomes the consequence's time", () => {
  const SENTENCE = "The office closes tomorrow, and you should submit the course form to avoid a late fee.";

  it("B's reproduction: provider quotes 'late fee' and lists 'tomorrow' -> no consequence time", async () => {
    expect(await timing({ title: "Submit the course form", notes: SENTENCE }, out(["avoid a late fee"], [{ quote: "tomorrow", kind: "other" }])))
      .toEqual({ times: [], questions: [] });
  });

  it("same, provider lists 'tomorrow' as a deadline", async () => {
    expect((await timing({ title: "Submit the course form", notes: SENTENCE }, out(["late fee"], [{ quote: "tomorrow", kind: "deadline" }]))).times).toEqual([]);
  });

  it("same, with NO date listed (the scan stays inside the fee's own clause)", async () => {
    expect((await timing({ title: "Submit the course form", notes: SENTENCE }, out(["late fee"]))).times).toEqual([]);
  });

  it("same, even if the provider ALSO quotes 'closes' as consequence evidence", async () => {
    expect((await timing({ title: "Submit the course form", notes: SENTENCE }, out(["late fee", "closes"]))).times).toEqual([]);
  });

  it("a date in another sentence is never tied", async () => {
    expect((await timing({ title: "Pay rent", notes: "The landlord visits tomorrow. Late fee otherwise." }, out(["Late fee"]))).times).toEqual([]);
  });

  it("another actor's obligation in the same clause is not the user's consequence", async () => {
    expect((await timing({ title: "Check the invoice", notes: "The vendor must pay a late fee tomorrow" }, out(["late fee"]))).times).toEqual([]);
  });
});

describe("Ambiguous consequence dates are unresolved timing, never a guess", () => {
  it("'late fee after 03/04' without a date-order preference -> a question, no time", async () => {
    const r = await timing({ title: "Pay the tuition, late fee after 03/04" }, out(["late fee"]));
    expect(r.times).toEqual([]);
    expect(r.questions).toEqual([expect.stringContaining("03/04")]);
  });

  it("with the user's DMY preference, 03/04 resolves to 3 April", async () => {
    expect((await timing({ title: "Pay the tuition, late fee after 03/04" }, out(["late fee"]), "DMY")).times).toEqual(["2027-04-03T20:59:59Z"]);
  });
});

describe("Review round 3 (B, at f904f7d): each date is tied to the event it describes", () => {
  const DEC18 = "2026-12-18T20:59:59Z";
  const B_TEXT = "I received the invoice today and a late fee applies on December 18.";

  it("B's case: 'today' is when the invoice arrived; the fee happens on December 18 (provider lists both dates)", async () => {
    expect(await timing({ title: "Pay the supplier invoice", notes: B_TEXT },
      out(["late fee"], [{ quote: "today", kind: "other" }, { quote: "December 18", kind: "other" }]))).toEqual({ times: [DEC18], questions: [] });
  });

  it("B's case with no provider date entries", async () => {
    expect((await timing({ title: "Pay the supplier invoice", notes: B_TEXT }, out(["late fee"]))).times).toEqual([DEC18]);
  });

  it("B's case with the whole fee phrase quoted", async () => {
    expect((await timing({ title: "Pay the supplier invoice", notes: B_TEXT }, out(["a late fee applies on December 18"]))).times).toEqual([DEC18]);
  });

  it("B's control: the same fixture with only the December 18 fee date gives the same answer", async () => {
    expect((await timing({ title: "Pay the supplier invoice", notes: "A late fee applies on December 18." }, out(["late fee"]))).times).toEqual([DEC18]);
  });

  it("the event order does not matter: 'a late fee applies on December 18 but I only got the invoice today'", async () => {
    expect((await timing({ title: "Pay the supplier invoice", notes: "A late fee applies on December 18 but I only got the invoice today." }, out(["late fee"]))).times).toEqual([DEC18]);
  });

  it("unclear relationship -> no time is tied (the service then asks): 'Pay rent tomorrow and avoid the late fee'", async () => {
    expect(await timing({ title: "Pay rent tomorrow and avoid the late fee" }, out(["late fee"]))).toEqual({ times: [], questions: [] });
  });

  it("'<do it> ON Friday or <fee>' has no deadline cue -> unclear, not tied", async () => {
    expect((await timing({ title: "Submit the form on Friday or pay a late fee" }, out(["late fee"]))).times).toEqual([]);
  });

  it("'<do it> BY Friday or <fee>' stays tied: the fee applies when that deadline is missed", async () => {
    expect((await timing({ title: "Submit the form by Friday or pay a late fee" }, out(["late fee"]))).times).toEqual([FRIDAY]);
  });

  it("temporal words are not event connectors: 'late fee after December 18', 'late fee the day after tomorrow'", async () => {
    expect((await timing({ title: "Pay the tuition, late fee after December 18" }, out(["late fee"]))).times).toEqual([DEC18]);
    expect((await timing({ title: "Pay the parking ticket, late fee the day after tomorrow" }, out(["late fee"]))).times).toEqual([FRIDAY]);
  });
});

