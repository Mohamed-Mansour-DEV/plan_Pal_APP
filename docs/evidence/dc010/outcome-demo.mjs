// DC-010 outcome demonstration: the six Section 4.6 reference examples.
//
// Uses the BUILT policy package, i.e. exactly what the API imports:
//   npm run build --workspace @plan-pal/domain
//   node docs/evidence/dc010/outcome-demo.mjs
// Fixed reference time, so the output is identical on every run (Blueprint 12).
import { classify, DEFAULT_POLICY_CONFIG } from "../../../packages/domain/dist/classification/index.js";

const NOW = new Date("2026-12-07T10:00:00Z"); // Mon 7 Dec 2026, 13:00 Europe/Istanbul
const TZ = "Europe/Istanbul";
const OWNER = "11111111-1111-4111-8111-111111111111";
const GOAL_COURSE = "a0000000-0000-4000-8000-000000000011"; // "Pass the course"
const GOAL_CERT = "a0000000-0000-4000-8000-000000000012"; // "Earn the cloud certification"
const endOfLocalDay = (ymd) => `${ymd}T20:59:59Z`;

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
const snapshot = (intervals) => ({ owner_id: OWNER, timezone: TZ, version: 3, intervals });
const flag = (value, evidence) => ({ value, evidence });
const none = { value: null, evidence: null };

function input({ task = {}, evidence = {}, confirmations = {}, availability, consequence_times = [], timing_questions = [] } = {}) {
  return {
    task: { id: "c0000000-0000-4000-8000-000000000010", owner_id: OWNER, version: 1, due_at: null, duration_minutes: null, goal_id: null, ...task },
    evidence: { goal_matches: [], critical_obligation: none, explicit_low_impact: none, deadline_candidate: null, time_sensitive_consequence: none, duration_candidate_minutes: null, ambiguities: [], ...evidence },
    active_goal_ids: [GOAL_COURSE, GOAL_CERT],
    locks: { important_lock: false, important: null, urgent_lock: false, urgent: null },
    confirmations: { no_deadline: false, no_time_sensitive_consequence: false, ...confirmations },
    availability: availability ?? snapshot(workingHours(70)),
    reserved_blocks: [],
    consequence_times,
    timing_questions,
    duration_questions: [],
    now: NOW,
    timezone: TZ,
    config: DEFAULT_POLICY_CONFIG,
  };
}

const examples = [
  ["1. Submit assessed assignment tomorrow (goal: pass the course)", "Q1", input({
    evidence: { goal_matches: [{ goal_id: GOAL_COURSE, reason: 'Task text: "assessed assignment"' }], critical_obligation: flag(true, '"Submit assessed assignment" (title)'), deadline_candidate: endOfLocalDay("2026-12-08") },
  })],
  ["2. Study for certification next month (credential goal, ample time)", "Q2", input({
    task: { duration_minutes: 240 },
    evidence: { goal_matches: [{ goal_id: GOAL_CERT, reason: 'Task text: "certification"' }], deadline_candidate: endOfLocalDay("2027-01-07") },
  })],
  ["3. Use optional coupon expiring tonight (explicitly not needed)", "Q3", input({
    evidence: { explicit_low_impact: flag(true, '"not needed" (notes)'), time_sensitive_consequence: flag(true, '"expires tonight" (title)'), deadline_candidate: endOfLocalDay("2026-12-07") },
  })],
  ["4. Browse optional wallpapers (user confirms no deadline / no impact)", "Q4", input({
    evidence: { explicit_low_impact: flag(true, '"optional" (title)') },
    confirmations: { no_deadline: true, no_time_sensitive_consequence: true },
  })],
  ["5a. Study calculus (no context)", "needs_clarification", input()],
  ["5b. Study calculus (after answers: linked to course goal, no deadline)", "Q2", input({
    task: { goal_id: GOAL_COURSE },
    confirmations: { no_deadline: true, no_time_sensitive_consequence: true },
  })],
  ["6. Client report in 5 days, needs 180 min, only 120 min free", "Q1", input({
    task: { due_at: "2026-12-12T10:00:00Z", duration_minutes: 180 },
    evidence: { critical_obligation: flag(true, '"client report" (title)'), deadline_candidate: "2026-12-12T10:00:00Z" },
    availability: snapshot([
      { id: "b0000000-0000-4000-8000-000000000001", owner_id: OWNER, version: 1, start_at: "2026-12-08T06:00:00Z", end_at: "2026-12-08T07:00:00Z" },
      { id: "b0000000-0000-4000-8000-000000000002", owner_id: OWNER, version: 1, start_at: "2026-12-10T06:00:00Z", end_at: "2026-12-10T07:00:00Z" },
    ]),
  })],
];

// Review of PR #14 (B): reproduced cases that must NOT produce the old results.
const reviewCases = [
  ["R1. Pay the bill: due next week, but 'late fee tomorrow' (was Q2)", "Q1", input({
    task: { due_at: "2026-12-14T20:59:59Z" },
    evidence: { goal_matches: [{ goal_id: GOAL_COURSE, reason: 'Task text: "tuition bill"' }], time_sensitive_consequence: flag(true, '"Late fee" (consequence)') },
    consequence_times: [endOfLocalDay("2026-12-08")],
  })],
  ["R2. 'Send the contract on 03/04', due tomorrow (was Q1 while asking)", "needs_clarification", input({
    task: { due_at: endOfLocalDay("2026-12-08") },
    evidence: { goal_matches: [{ goal_id: GOAL_COURSE, reason: 'Task text: "course contract"' }] },
    timing_questions: [{ id: "evidence.ambiguous_date.0", question: 'Does "03/04" mean 3 April or 4 March?' }],
  })],
];

console.log(`DC-010 outcome demonstration | policy ${DEFAULT_POLICY_CONFIG.policy_version} | now ${NOW.toISOString()} (${TZ})`);
console.log("No importance/urgency flags were selected by the user in any example.\n");
let failures = 0;
for (const [name, expected, inp] of examples) {
  const r = classify(inp);
  const got = r.quadrant ?? r.state;
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  console.log(`      expected ${expected} -> got ${got} (important=${r.important}, urgent=${r.urgent})`);
  console.log(`      reason codes: ${r.reason_codes.join(", ")}`);
  console.log(`      explanation:  ${r.explanation}`);
  if (r.capacity) console.log(`      capacity:     ${r.capacity.available_minutes} free min vs ${r.capacity.duration_minutes} min needed (availability v${r.capacity.availability_version})`);
  console.log("");
}
console.log(failures === 0 ? "All 6 reference examples produce the specified states." : `${failures} example(s) did not match.`);

console.log("\nReview of PR #14:\n");
let reviewFailures = 0;
for (const [name, expected, inp] of reviewCases) {
  const r = classify(inp);
  const got = r.quadrant ?? r.state;
  const ok = got === expected;
  if (!ok) reviewFailures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  console.log(`      expected ${expected} -> got ${got} (important=${r.important}, urgent=${r.urgent})`);
  console.log(`      reason codes: ${r.reason_codes.join(", ")}`);
  console.log(`      explanation:  ${r.explanation}`);
  console.log("");
}
console.log(reviewFailures === 0 ? "Both review cases behave as required." : `${reviewFailures} review case(s) did not match.`);
failures += reviewFailures;
process.exit(failures === 0 ? 0 : 1);
