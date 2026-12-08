# DC-010 sandbox pre-check (2026-12-07, after review round 3)

This is a pre-check I ran in a clean Linux sandbox before handing over the code. It is **not** a substitute for `collect-evidence.ps1`. The logs that script writes on the owner's machine (Windows, Node 24.21.0) are the authoritative evidence.

Environment: Linux, Node v22.23.5, TypeScript 6.0.3, the repository's own `tsconfig.base.json`, `tsconfig.tests.json`, `eslint.config.mjs` and `vitest.config.ts`. It also uses the team's real `tasks.ts` and `http.ts` (`lockProfile`, `patchTask`). Three of their imports that exist only in the repo (`ajv-formats`, `@plan-pal/contracts/validation`, `identity/boundary`) are stubbed here.

| Check | Result |
|---|---|
| `npm run typecheck --workspaces` (domain + api) | exit 0 |
| `tsc -p tsconfig.tests.json` | exit 0 (apart from the team-only imports above) |
| `eslint .` | exit 0, no findings |
| All suites (`packages/domain/dist` deleted first) | **442 passed**, 3 skipped (live provider). This includes 44 sandbox-only PostgreSQL checks. The repo total is higher because the sandbox doesn't have `tests/foundation`. |
| DC-010 tests (`tests/domain`, `policy-service`, `lock-order`, `consequence-timing`) | **190 passed** (7 files) |
| Invariants over 3,000 generated inputs | 11/11 hold |
| Outcome demonstration (`outcome-demo.mjs`) | 6/6 reference examples + both round-1 review cases; output below |
| **Real PostgreSQL 19 server** (two real connections) | migration 002 loads; **20/20** persistence checks; deadlock race: reviewed code → `40P01 deadlock detected`, fixed code → never (20/20 races) |

## Review round 3 (B, PR #14 at f904f7d): reproduced, then fixed

| B's case | On `f904f7d` | Now |
|---|---|---|
| "I received the invoice today and a late fee applies on December 18." | fee tied to **today** and **18 Dec** → earliest is today → **Q1** | fee tied to **18 Dec** only → **Q2** |
| B's control: the same fixture with only December 18 | Q2 | Q2 (the same answer) |
| "Pay rent tomorrow and avoid the late fee" (unclear relationship) | tied to tomorrow → urgent | no date tied → **asks** "By when do you need to act…?" |

Reproduced directly: on `f904f7d`, `consequenceTiming` returned `["2026-12-02T20:59:59Z", "2026-12-18T20:59:59Z"]` (today and 18 Dec); now it returns `["2026-12-18T20:59:59Z"]`. Of the 12 round-3 tests, the 7 that cover B's case and the unclear relationships fail on `f904f7d`. The other 5 are guards that pass on both: B's control, "by Friday or fee", temporal words, and event order.

| Injected bug (round 3) | Failing tests |
|---|---|
| No split into events inside the clause (B's bug) | 7 |
| Dates from other parts of the clause accepted | 7 |
| "by Friday or <fee>" exception removed | 2 |
| Any "<date> or <fee>" tied without a deadline cue | 1 |
| Temporal words (after / before / until) treated as connectors | 4 |

## Review round 2 (B, PR #14 at 7f7c8fc): reproduced, then fixed

| B's case | On `7f7c8fc` | Now |
|---|---|---|
| "Late fee if it is not paid tomorrow", the provider lists **no** separate date, due next week | the fee is missed → pending | **Q1**: the date is found in the fee's own clause |
| "The office closes tomorrow, and you should submit the course form to avoid a late fee." | **classified** (false Q1 from the office's date) | **pending**: the fee's clause has no date, so its timing is asked |

The reviewed code fails 3 of the 4 round-2 service tests. The fourth is a guard: with a real due date tomorrow, the task is still Q1 because of the deadline, and it passes on both versions. All 14 consequence-timing cases pass. They cover dates inside the quote, the consequence as subject ("a late fee applies from Friday"), "by Friday or pay a late fee", other sentences, other actors ("the vendor must pay…"), the provider also quoting "closes", and ambiguous "03/04" with and without a date-order preference.

## Mutation checks (do the tests catch real mistakes?)

For each line, I put a deliberate bug into the code, ran the tests, then reverted it. The tests failed every time:

| Injected bug (round 2) | Failing tests |
|---|---|
| Scan the whole text instead of the consequence's own clause | 7 |
| Only provider date entries, no text scan (B's case 1) | 10 |
| Accept provider dates from any clause (B's case 2) | 3 |
| No other-event / other-actor check | 2 |
| Consequence quote not removed before that check | 1 |
| Ambiguous consequence date silently dropped | 2 |
| Service ignores consequence-date questions | 1 |
| **Round 1:** unresolved timing ignored (9), consequence within 48h ignored (7), unknown timing ignored with a deadline (3), consequence dates dropped (4), classified result asks (2), availability horizon (1), unresolved text duration (1), confirmation conflict (1), deadlock lock order (1) | all caught |
| **Earlier rounds:** unknown → Q4 (48), same-day conflict (2), locked value overwritten (1), availability change (1), failure erases locks (1), AI called when both locked (1), `<` vs `<=` capacity (2) | all caught |

## Real PostgreSQL server: persistence and the deadlock race

Setup: PostgreSQL 19 (`embedded-postgres`) with the team's unmodified `db/migrations/002_dc002_contract_baseline.sql`, the real DC-009 adapter (scripted provider), `createClassificationPorts`, and the team's real `lockProfile` and `patchTask`. The race pauses one transaction right after its first row lock, starts the other, and lets PostgreSQL decide. These harnesses exist only in the sandbox and are not committed.

```
reviewed code: ["ERROR 40P01 deadlock detected","edited"]
 ✓ real PostgreSQL: classification save racing a task edit > REVIEWED code (c06d830): opposite lock order -> PostgreSQL detects a deadlock
fixed code: ["saved","edited"]
 ✓ real PostgreSQL: classification save racing a task edit > FIXED code: same lock order -> no deadlock; the save commits, then the edit commits and marks it stale
 ✓ real PostgreSQL: classification save racing a task edit > FIXED code, repeated 20 times: never a deadlock
edit first: ["edited","stale"]
 ✓ real PostgreSQL: classification save racing a task edit > FIXED code, edit FIRST: the save waits, sees the newer task version and discards its result (stale), no deadlock
 ✓ DC-010 persistence on the real DC-002 schema > goal-linked far deadline -> Q2 persisted with evidence, reason codes and a history record
 ✓ DC-010 persistence on the real DC-002 schema > capacity warning uses availability rows and OTHER tasks' saved blocks
 ✓ DC-010 persistence on the real DC-002 schema > needs_clarification is stored with NULL quadrant (DB invariant holds), never Q4
 ✓ DC-010 persistence on the real DC-002 schema > provider failure is stored as state 'failed' with no quadrant
 ✓ DC-010 persistence on the real DC-002 schema > task edited during the provider call -> stale, nothing written
 ✓ DC-010 persistence on the real DC-002 schema > context changed during the provider call -> stale
 ✓ DC-010 persistence on the real DC-002 schema > user locked a dimension during the provider call -> stale (locks are never overwritten)
 ✓ DC-010 persistence on the real DC-002 schema > user changed a LOCKED value during the provider call (lock still on) -> stale, user's value kept
 ✓ DC-010 persistence on the real DC-002 schema > availability changed after it was read, while capacity decided urgency -> stale
 ✓ DC-010 persistence on the real DC-002 schema > availability change is irrelevant when capacity was not used (deadline within 48h)
 ✓ DC-010 persistence on the real DC-002 schema > provider failure keeps a locked value in the database
 ✓ DC-010 persistence on the real DC-002 schema > both dimensions locked -> saved as manual without any provider call
 ✓ DC-010 persistence on the real DC-002 schema > review PR #14: '03/04' + due tomorrow is stored as needs_clarification, never Q1
 ✓ DC-010 persistence on the real DC-002 schema > review PR #14: late fee tomorrow on a task due next month is stored as Q1, never Q2
 ✓ DC-010 persistence on the real DC-002 schema > review round 2: 'late fee tomorrow' with NO provider date entry is stored as Q1
 ✓ DC-010 persistence on the real DC-002 schema > review round 2: B's 'office closes tomorrow ... late fee' sentence is stored as needs_clarification, not Q1
 ✓ DC-010 persistence on the real DC-002 schema > review round 3: 'invoice today and a late fee on December 18' is stored as Q2 (today is not the fee date)
 ✓ DC-010 persistence on the real DC-002 schema > existing locks are read and respected
 ✓ DC-010 persistence on the real DC-002 schema > another owner's task id is not found and nothing is written
 ✓ DC-010 persistence on the real DC-002 schema > availability snapshot reads only the owner's overlapping intervals, as UTC strings
```

## Outcome demonstration output

```
DC-010 outcome demonstration | policy dc010-policy-1 | now 2026-12-07T10:00:00.000Z (Europe/Istanbul)
No importance/urgency flags were selected by the user in any example.

PASS  1. Submit assessed assignment tomorrow (goal: pass the course)
      expected Q1 -> got Q1 (important=true, urgent=true)
      reason codes: quadrant.Q1, importance.goal_contribution, importance.critical_obligation, urgency.deadline_within_window
      explanation:  Q1 Do first. Important because it supports one of your active goals (Task text: "assessed assignment") and it is a critical obligation ("Submit assessed assignment" (title)). Urgent: due Tue 8 Dec 2026, 23:59 (Europe/Istanbul), within 48 hours.

PASS  2. Study for certification next month (credential goal, ample time)
      expected Q2 -> got Q2 (important=true, urgent=false)
      reason codes: quadrant.Q2, importance.goal_contribution, urgency.deadline_beyond_window
      explanation:  Q2 Schedule. Important because it supports one of your active goals (Task text: "certification"). Not urgent yet: due Thu 7 Jan 2027, 23:59 (Europe/Istanbul), more than 48 hours away, with 11280 free minutes before it for a 240-minute task.
      capacity:     11280 free min vs 240 min needed (availability v3)

PASS  3. Use optional coupon expiring tonight (explicitly not needed)
      expected Q3 -> got Q3 (important=false, urgent=true)
      reason codes: quadrant.Q3, importance.explicit_low_impact, urgency.deadline_within_window, urgency.time_sensitive_consequence
      explanation:  Q3 Handle quickly. Not important: you described it as low impact ("not needed" (notes)). Urgent: due Mon 7 Dec 2026, 23:59 (Europe/Istanbul), within 48 hours.

PASS  4. Browse optional wallpapers (user confirms no deadline / no impact)
      expected Q4 -> got Q4 (important=false, urgent=false)
      reason codes: quadrant.Q4, importance.explicit_low_impact, urgency.no_time_pressure_confirmed
      explanation:  Q4 Consider later. Not important: you described it as low impact ("optional" (title)). Not urgent: you confirmed there is no deadline or time-sensitive consequence.

PASS  5a. Study calculus (no context)
      expected needs_clarification -> got needs_clarification (important=null, urgent=null)
      reason codes: state.needs_clarification, importance.unknown, urgency.unknown
      explanation:  Needs clarification. Importance is unknown: no goal, responsibility or consequence was given. Urgency is unknown: no deadline or time-sensitive consequence was given. Questions: What goal or responsibility does this support? What happens if you do not do this? Is there a date by which this must be done?

PASS  5b. Study calculus (after answers: linked to course goal, no deadline)
      expected Q2 -> got Q2 (important=true, urgent=false)
      reason codes: quadrant.Q2, importance.goal_contribution, urgency.no_time_pressure_confirmed
      explanation:  Q2 Schedule. Important because you linked it to one of your active goals. Not urgent: you confirmed there is no deadline or time-sensitive consequence.

PASS  6. Client report in 5 days, needs 180 min, only 120 min free
      expected Q1 -> got Q1 (important=true, urgent=true)
      reason codes: quadrant.Q1, importance.critical_obligation, urgency.capacity_warning
      explanation:  Q1 Do first. Important because it is a critical obligation ("client report" (title)). Urgent: due Sat 12 Dec 2026, 13:00 (Europe/Istanbul), but only 120 free minutes remain before it for a 180-minute task. It may not fit; this is a capacity warning, not a promise that it can be scheduled.
      capacity:     120 free min vs 180 min needed (availability v3)

All 6 reference examples produce the specified states.

Review of PR #14:

PASS  R1. Pay the bill: due next week, but 'late fee tomorrow' (was Q2)
      expected Q1 -> got Q1 (important=true, urgent=true)
      reason codes: quadrant.Q1, importance.goal_contribution, urgency.time_sensitive_consequence
      explanation:  Q1 Do first. Important because it supports one of your active goals (Task text: "tuition bill"). Urgent: the consequence you described ("Late fee" (consequence)) happens Tue 8 Dec 2026, 23:59 (Europe/Istanbul), within 48 hours; even though the task itself is due Mon 14 Dec 2026, 23:59 (Europe/Istanbul).

PASS  R2. 'Send the contract on 03/04', due tomorrow (was Q1 while asking)
      expected needs_clarification -> got needs_clarification (important=true, urgent=null)
      reason codes: state.needs_clarification, importance.goal_contribution, urgency.timing_unresolved
      explanation:  Needs clarification. Important because it supports one of your active goals (Task text: "course contract"). Urgency is pending: a date or deadline in the task could not be resolved. Questions: Does "03/04" mean 3 April or 4 March?

Both review cases behave as required.
```
