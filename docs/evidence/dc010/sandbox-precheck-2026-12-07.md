# DC-010 sandbox pre-check (2026-12-07)

This is a pre-check I ran in a clean Linux sandbox before handing over the code. It is **not** a substitute for `collect-evidence.ps1`. The logs that script writes on the owner's machine (Windows, Node 24.21.0) are the authoritative evidence.

Environment: Linux, Node v22.23.5, TypeScript 6.0.3, the repository's own `tsconfig.base.json`, `tsconfig.tests.json`, `eslint.config.mjs` and `vitest.config.ts` (including the DC-010 changes).

| Check | Result |
|---|---|
| `npm run typecheck --workspaces` (domain + api) | exit 0 |
| `tsc -p tsconfig.tests.json` | exit 0 |
| `eslint .` | exit 0, no findings |
| `vitest run` (`packages/domain/dist` deleted first, to prove the tests need no build) | **335 passed**, 3 skipped (live provider). The sandbox has the classification and DC-010 suites but not `tests/foundation`, so the repo total is higher. |
| DC-010 tests (`tests/domain` + `policy-service.test.ts`) | **127 passed** (5 files) |
| Invariants over 3,000 generated inputs (`invariants.test.ts`) | 8/8 hold; every outcome (Q1–Q4, clarification) and every reason code occurs in the generated set |
| Outcome demonstration (`outcome-demo.mjs`) | 6/6 reference examples match; output below |
| Persistence on real PostgreSQL | **15/15 passed**, see below |

## Mutation checks (do the tests catch real mistakes?)

For each line, I put a deliberate bug into the code, ran the tests, then reverted it. The tests failed every time:

| Injected bug | Failing tests |
|---|---|
| Unknown importance/urgency becomes Q4 | 48 |
| Same-day due date vs text date treated as a conflict (old rule) | 2 |
| Save ignores a locked value changed during the AI call | 1 (real PostgreSQL) |
| Save ignores an availability change during the AI call | 1 (real PostgreSQL) |
| Provider failure erases locked values | 1 |
| AI called even though both dimensions are locked | 1 |
| Availability version not passed to the save | 1 |
| Capacity check uses `<` instead of `<=` (earlier round) | 2 |
| Importance contradiction ignored (earlier round) | 8 |
| The task's own saved block subtracted from its free time (earlier round) | caught (at least 1) |

## Persistence on real PostgreSQL

Setup: PGlite (PostgreSQL in-process) with `btree_gist`, loaded with the team's unmodified `db/migrations/002_dc002_contract_baseline.sql`. Each check runs `classifyTask` end to end, using the real DC-009 adapter (with a scripted provider) and `createClassificationPorts`. This harness exists only in the sandbox and is not committed. The team's own DB-test harness (`test:*:db`) needs a live PostgreSQL, so a DC-010 DB test in that style can follow once B confirms the harness conventions.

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
 ✓ existing locks are read and respected
 ✓ another owner's task id is not found and nothing is written
 ✓ availability snapshot reads only the owner's overlapping intervals, as UTC strings

Tests  15 passed (15)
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
```
