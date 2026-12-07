# DC-010 sandbox pre-check (2026-12-07, after review round 1)

This is a pre-check I ran in a clean Linux sandbox before handing over the code. It is **not** a substitute for `collect-evidence.ps1`. The logs that script writes on the owner's machine (Windows, Node 24.21.0) are the authoritative evidence.

Environment: Linux, Node v22.23.5, TypeScript 6.0.3, the repository's own `tsconfig.base.json`, `tsconfig.tests.json`, `eslint.config.mjs` and `vitest.config.ts` (including the DC-010 changes). It also uses the team's real `tasks.ts` and `http.ts` (`lockProfile`, `patchTask`). Three of their imports that exist only in the repo (`ajv-formats`, `@plan-pal/contracts/validation`, `identity/boundary`) are stubbed in the sandbox. The lock-order test doesn't use them.

| Check | Result |
|---|---|
| `npm run typecheck --workspaces` (domain + api) | exit 0 |
| `tsc -p tsconfig.tests.json` | exit 0 (apart from the team-only imports above) |
| `eslint .` | exit 0, no findings |
| All suites (`packages/domain/dist` deleted first, so the tests need no build) | **385 passed**, 3 skipped (live provider). This includes the 17 sandbox-only PostgreSQL checks. The repo total is higher because the sandbox doesn't have `tests/foundation`. |
| DC-010 tests (`tests/domain` + `policy-service.test.ts` + `lock-order.test.ts`) | **160 passed** (6 files) |
| Invariants over 3,000 generated inputs (`invariants.test.ts`) | 11/11 hold, including "an open timing question never coexists with a decided urgency" and "a consequence within 48h is never ignored" |
| Outcome demonstration (`outcome-demo.mjs`) | 6/6 reference examples + both review cases; output below |
| Persistence on real PostgreSQL | **17/17 passed**, see below |

## Review round 1 (B, PR #14 at c06d830): reproduced, then fixed

Every new regression test was first run against the **reviewed code**:

| Finding | On the reviewed code | After the fix |
|---|---|---|
| A verified "late fee tomorrow" on a task due next week | classified **not urgent (Q2)** | **Q1**: consequence time resolved independently |
| A late fee with no date, on a task due next week | Q2 | **pending**, with the question "By when do you need to act…?" |
| "03/04" with a due date tomorrow | saved as **Q1** while asking about 03/04 | **needs_clarification**, with the 03/04 question |
| A classified result with leftover DC-009 questions | Q1 + questions | Q1, no blocking questions; the rest are `follow_up_questions` |
| Lock order, save vs. `patchTask` | save: tasks → user_profiles (opposite) | both: user_profiles → tasks → classifications |

All 8 new service tests and the lock-order test **failed** on the reviewed code and **pass** now.

## Mutation checks (do the tests catch real mistakes?)

For each line, I put a deliberate bug into the code, ran the tests, then reverted it. The tests failed every time:

| Injected bug | Failing tests |
|---|---|
| Unresolved timing (e.g. "03/04") ignored | 9 |
| A consequence within 48h ignored (the late-fee bug) | 7 |
| Unknown consequence timing ignored when a deadline exists | 3 |
| Service drops the consequence dates | 4 |
| A classified result returns DC-009 questions (old behaviour) | 2 |
| Availability not fetched up to the consequence time | 1 |
| Unresolved text duration ignored when capacity depends on it | 1 |
| Consequence vs. "no consequence" confirmation conflict ignored | 1 |
| Save locks tasks before the profile (deadlock order) | 1 |
| Earlier rounds: unknown → Q4 (48), same-day conflict (2), locked value overwritten (1), availability change ignored (1), failure erases locks (1), AI called when both locked (1), `<` vs `<=` capacity (2) | all caught |

## Persistence on real PostgreSQL

Setup: PGlite (PostgreSQL in-process) with `btree_gist`, loaded with the team's unmodified `db/migrations/002_dc002_contract_baseline.sql`. Each check runs `classifyTask` end to end, using the real DC-009 adapter (with a scripted provider), `createClassificationPorts` and the team's real `lockProfile`. This harness exists only in the sandbox and is not committed.

```
 ✓ goal-linked far deadline -> Q2 persisted with evidence, reason codes and a history record
 ✓ capacity warning uses availability rows and OTHER tasks' saved blocks
 ✓ needs_clarification is stored with NULL quadrant (DB invariant holds), never Q4
 ✓ provider failure is stored as state 'failed' with no quadrant
 ✓ task edited during the provider call -> stale, nothing written
 ✓ context changed during the provider call -> stale
 ✓ user locked a dimension during the provider call -> stale (locks are never overwritten)
 ✓ user changed a LOCKED value during the provider call (lock still on) -> stale, user's value kept
 ✓ availability changed after it was read, while capacity decided urgency -> stale
 ✓ availability change is irrelevant when capacity was not used (deadline within 48h)
 ✓ provider failure keeps a locked value in the database
 ✓ both dimensions locked -> saved as manual without any provider call
 ✓ review PR #14: '03/04' + due tomorrow is stored as needs_clarification, never Q1
 ✓ review PR #14: late fee tomorrow on a task due next month is stored as Q1, never Q2
 ✓ existing locks are read and respected
 ✓ another owner's task id is not found and nothing is written
 ✓ availability snapshot reads only the owner's overlapping intervals, as UTC strings

Tests  17 passed (17)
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
