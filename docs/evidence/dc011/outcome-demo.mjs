// DC-011 outcome demonstration: the four acceptance criteria, step by step.
//
// Uses the BUILT policy package, i.e. exactly what the API imports:
//   npm run build --workspace @plan-pal/domain
//   node docs/evidence/dc011/outcome-demo.mjs
// Fixed reference time, so the output is identical on every run (Blueprint 12).
// Runs without a database. The same behaviour through the real HTTP routes and
// PostgreSQL is proven by `npm run test:classification:db` (CI step "Verify
// DC-011 classification lifecycle, history and concurrency").
import {
  classify, DEFAULT_POLICY_CONFIG, interpretAnswer, nextRefreshAt,
} from "../../../packages/domain/dist/classification/index.js";

const NOW = new Date("2026-12-07T10:00:00Z"); // Mon 7 Dec 2026, 13:00 Europe/Istanbul
const TZ = "Europe/Istanbul";
const OWNER = "11111111-1111-4111-8111-111111111111";
const GOAL = "a0000000-0000-4000-8000-000000000011";
const goals = [{ id: GOAL, title: "Pass the course", active: true }];
const HOUR = 3_600_000;
const at = (hours, from = NOW) => new Date(from.getTime() + hours * HOUR).toISOString().replace(/\.\d{3}Z$/, "Z");

function workingHours(days) {
  const out = [];
  for (let d = 0; d < days; d++) {
    const day = new Date(Date.parse("2026-12-07T00:00:00Z") + d * 86_400_000);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const ymd = day.toISOString().slice(0, 10);
    out.push({ id: `b0000000-0000-4000-8000-${String(d).padStart(12, "0")}`, owner_id: OWNER, version: 1, start_at: `${ymd}T06:00:00Z`, end_at: `${ymd}T14:00:00Z` });
  }
  return out;
}
const none = { value: null, evidence: null };
const unlocked = { important_lock: false, important: null, urgent_lock: false, urgent: null };

function input({ task = {}, locks = unlocked, confirmations = {}, now = NOW } = {}) {
  return {
    task: { id: "c0000000-0000-4000-8000-000000000010", owner_id: OWNER, version: 1, due_at: null, duration_minutes: null, goal_id: null, ...task },
    evidence: { goal_matches: [], critical_obligation: none, explicit_low_impact: none, deadline_candidate: null, time_sensitive_consequence: none, duration_candidate_minutes: null, ambiguities: [] },
    active_goal_ids: [GOAL],
    locks,
    confirmations: { no_deadline: false, no_time_sensitive_consequence: false, ...confirmations },
    availability: { owner_id: OWNER, timezone: TZ, version: 1, intervals: workingHours(70) },
    reserved_blocks: [], consequence_times: [], timing_questions: [], duration_questions: [],
    now, timezone: TZ, config: DEFAULT_POLICY_CONFIG,
  };
}
const show = (label, r) => console.log(`  ${label.padEnd(46)} -> ${String(r.quadrant ?? r.state).padEnd(19)} important=${r.important} urgent=${r.urgent}\n  ${" ".repeat(49)}"${r.explanation.split(". ").slice(0, 2).join(". ")}"`);
let failures = 0;
const expect = (ok, what) => { if (!ok) { failures++; console.log(`  FAIL: ${what}`); } else console.log(`  OK:   ${what}`); };

console.log("1. Clarification transitions a task into a real quadrant");
const vague = classify(input());
show('"Study calculus" (no context)', vague);
console.log(`  open questions: ${vague.questions.map((q) => q.id).join(", ")}`);
const goalAnswer = interpretAnswer("importance.goal_or_responsibility", "Pass the course", { timezone: TZ, goals });
const deadlineAnswer = interpretAnswer("urgency.deadline", "none", { timezone: TZ, goals });
console.log(`  answers -> ${JSON.stringify(goalAnswer.effect)}, ${JSON.stringify(deadlineAnswer.effect)}`);
const clarified = classify(input({ task: { goal_id: goalAnswer.effect.goal_id }, confirmations: { no_deadline: true, no_time_sensitive_consequence: true } }));
show("after the answers", clarified);
expect(vague.state === "needs_clarification" && clarified.quadrant === "Q2", "needs_clarification -> Q2 (classified)");

console.log("\n2. Locked importance survives deadline and context updates");
const base = { goal_id: GOAL, due_at: at(120), duration_minutes: 60 };
const lockNotImportant = { important_lock: true, important: false, urgent_lock: false, urgent: null };
const auto = classify(input({ task: base }));
show("goal task due in 5 days (automatic)", auto);
const locked = classify(input({ task: base, locks: lockNotImportant }));
show('user sets "not important" (locked)', locked);
const nearer = classify(input({ task: { ...base, due_at: at(20) }, locks: lockNotImportant }));
show("deadline moved to 20 hours away", nearer);
const goalGone = classify({ ...input({ task: { ...base, due_at: at(20) }, locks: lockNotImportant }), active_goal_ids: [] });
show("goal deactivated (context change)", goalGone);
expect(auto.quadrant === "Q2" && locked.quadrant === "Q4" && nearer.quadrant === "Q3" && nearer.important === false && goalGone.important === false,
  "importance stays false (locked) while urgency follows the deadline: Q2 -> Q4 -> Q3");

console.log("\n3. Unlocking restores the policy");
const restored = classify(input({ task: { ...base, due_at: at(20) } }));
show("return to automatic", restored);
expect(restored.quadrant === "Q1" && restored.important === true && restored.reason_codes.includes("importance.goal_contribution"),
  "importance is decided by the policy again (goal contribution) -> Q1");

console.log("\n4. An approaching deadline changes urgency, with an explanation");
const today = input({ task: { goal_id: GOAL, due_at: at(72), duration_minutes: 60 } });
const before = classify(today);
const due = nextRefreshAt(today, before);
show("due in 72 hours", before);
console.log(`  next refresh due at ${due} (deadline enters the 48h window, or the daily capacity check)`);
const later = new Date(NOW.getTime() + 25 * HOUR);
const after = classify({ ...today, now: later });
show(`refresh at ${later.toISOString().slice(0, 16)}Z`, after);
console.log(`  the API prefixes the explanation: "Updated automatically: ${before.quadrant} -> ${after.quadrant}." and records history`);
expect(before.quadrant === "Q2" && after.quadrant === "Q1" && Date.parse(due) <= later.getTime(), "Q2 -> Q1 once the deadline is within 48 hours");

console.log("\n5. Block times remain unchanged");
console.log("  The policy never receives a block to change; the lifecycle code never writes schedule_blocks.");
console.log("  Proven against PostgreSQL by: 'a saved block keeps its times and version through priority, clarification, edits and refreshes'.");

console.log(`\n${failures === 0 ? "ALL OUTCOME CHECKS PASSED" : `${failures} OUTCOME CHECK(S) FAILED`}`);
process.exitCode = failures === 0 ? 0 : 1;
