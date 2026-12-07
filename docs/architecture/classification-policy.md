# DC-010: Deterministic Eisenhower classification policy

**Source:** Execution Blueprint v1.0, Section 4 (4.3 importance, 4.4 urgency, 4.5 quadrant mapping, 4.6 reference examples); DC-002 contracts (`Evidence`, `Classification`, `Availability`).
**Owner:** C · **Reviewer:** B · **Dependencies:** DC-009 (merged), DC-014 (pending; mock availability agreed with B).

## Where the code is

| Part | Location | I/O |
|---|---|---|
| Policy (Section 4) | `packages/domain/classification/` (`importance.ts`, `urgency.ts`, `capacity.ts`, `policy.ts`), workspace package `@plan-pal/domain` | None. Pure functions with an injected `now` |
| Service | `apps/api/src/modules/classification/policy-service.ts` | Only through injected ports |
| Persistence | `apps/api/src/modules/domain/classifications.ts` | PostgreSQL (DC-002 tables), owner-scoped |
| Rule tests | `tests/domain/classification/` | none |
| Service tests | `tests/integration/classification/policy-service.test.ts` | Real DC-009 adapter with scripted provider output, mock availability |

## Pipeline

```
task + owned profile (DC-008, DC-007)
  -> DC-009 evidence (schema-valid, verified quotes)
  -> availability snapshot (DC-014, agreed interface) + saved blocks (never proposals)
  -> policy: importance (4.3) and urgency (4.4) decided independently
  -> quadrant (4.5) or needs_clarification
  -> DC-002 Classification persisted (evidence, reason codes, explanation, versions)
```

Provider refusal, timeout or invalid output becomes `state: failed` with no quadrant, never a default Q4 (4.2). A failure never erases a value the user locked.

If the user has locked **both** dimensions, no AI call is made. The policy runs without evidence and the result is saved with `source: manual`.

## Importance (4.3)

| Order | Condition | Result | Reason code |
|---|---|---|---|
| 1 | `important_lock` | the locked value | `importance.locked` |
| 5 | high-impact **and** explicit low-impact evidence | unknown + question | `importance.conflict` |
| 2 | DC-009 goal match to an **active** goal, the user's explicit `goal_id` link to an active goal, or `critical_obligation = true` | true | `importance.goal_contribution`, `importance.critical_obligation` |
| 3 | `explicit_low_impact = true`, no conflicting evidence | false | `importance.explicit_low_impact` |
| 4 | otherwise | unknown + *"What goal or responsibility does this support?"*, *"What happens if you do not do this?"* | `importance.unknown` |

## Urgency (4.4)

The window is `urgency_window_hours`, which defaults to **48** (configurable, and the same value is used in explanations and tests).

| Order | Condition | Result | Reason code |
|---|---|---|---|
| 1 | `urgent_lock` | the locked value, with a warning if locked "not urgent" but due within the window | `urgency.locked`, `urgency.lock_conflicts_deadline` |
| – | task `due_at` and the text's `deadline_candidate` differ | unknown + question | `urgency.deadline_conflict` |
| – | the user confirmed "no deadline", but one exists | unknown + question | `urgency.conflict` |
| 2 | deadline passed / within the window | true (unless the text says "no rush" → conflict question) | `urgency.deadline_passed`, `urgency.deadline_within_window` (+ `urgency.time_sensitive_consequence`) |
| 3 | later deadline and free minutes before it ≤ duration | true, with a **capacity warning** | `urgency.capacity_warning` |
| 3 | later deadline and enough free time | false | `urgency.deadline_beyond_window` |
| 3 | availability could not be loaded | unknown + question | `urgency.capacity_unknown` |
| 3 | duration unknown and 15 ≤ free minutes ≤ 480 | unknown + *"How long will this take?"* | `urgency.duration_unknown` |
| 4 | time-sensitive consequence with no time | unknown + question | `urgency.consequence_timing_unknown` |
| 5 | the user confirmed no deadline **and** no time-sensitive consequence | false | `urgency.no_time_pressure_confirmed` |
| 5 | the user's own text says there's no time pressure ("no rush", "whenever") | false | `urgency.no_time_pressure_stated` |
| 6 | otherwise | unknown + *"Is there a date by which this must be done?"* | `urgency.unknown` |

**Capacity:** the free minutes are the availability intervals clipped to `[now, deadline)` (half-open), minus **other** tasks' saved blocks. The task's own block isn't subtracted, and plan proposals are never used, so there's no recursive loop. Durations are 15–480 minutes (DC-002). That means a task without a duration can still be decided when fewer than 15 or more than 480 minutes are free.

## Quadrant (4.5)
Q1 Do first · Q2 Schedule · Q3 Handle quickly · Q4 Consider later. If either dimension is unknown, the quadrant is `null` and the state is `needs_clarification`. **Unknown input never becomes Q4.** This is tested for every combination of importance and urgency evidence, and with 3,000 generated inputs (`invariants.test.ts`).

## Packaging

The policy is the workspace package `@plan-pal/domain` and is imported as `@plan-pal/domain/classification`. The API's `tsconfig` has `rootDir: src`, so a relative import from `apps/api` into `packages/` would not compile. Because of that, `apps/api` depends on the package, and its `prebuild`/`pretypecheck` scripts build it first. Tests import the TypeScript source directly through a Vitest alias and a `tsconfig.tests.json` `paths` entry, so they need no build step.

## Persistence and concurrency

`classifyTask` uses three short steps and never holds a transaction open while the provider call runs:

1. **Read** (each in its own transaction): the owner-scoped task, profile context, locks, availability, and saved blocks of *other* tasks.
2. **Decide**: the DC-009 provider call and the pure policy, with no database access.
3. **Save** (one transaction): `SELECT … FOR UPDATE` on the task, then re-check:
   - the task `version`;
   - the availability version (`user_profiles.schedule_version`), but only when capacity decided urgency;
   - the profile `context_version`;
   - both locks: the lock flags **and** the locked values.
   If anything changed, the result is discarded as `stale` and nothing is written. The profile row is read `FOR SHARE`. Rows are locked in the order tasks → user_profiles → classifications, which can't deadlock with the existing task and profile updates: those lock tasks → classifications and user_profiles → classifications. Otherwise the `classifications` row is upserted. A `classification_history` snapshot `{previous, current}` is added only when `important`, `urgent`, `quadrant` or `state` changed.

The row always satisfies the migration's own checks: `quadrant_boolean_invariant`, `classified` requires a quadrant, source and timestamp, and unresolved states have a `NULL` quadrant. This was verified against real PostgreSQL loaded with `db/migrations/002_dc002_contract_baseline.sql`; see the evidence folder.

**Interim availability adapter.** Until DC-014 merges, `readAvailabilitySnapshot` reads the existing `availability` table directly. It is read-only and returns the agreed shape, with `version = user_profiles.schedule_version`. Once DC-014 lands, it should be swapped for DC-014's module.

**No HTTP route in DC-010.** Classification costs an AI call. The Free tier must never trigger one, and entitlement and consent gating isn't built yet. `classifyTask` is therefore a service for the classification job path, not a public endpoint.

## Shared decisions

1. **Availability interface (agreed with B, 2026-12-07).** `getAvailabilitySnapshot(ownerId, fromUtc, toUtc) → { owner_id, timezone, version, intervals: Availability[] }`. DC-010 uses mock availability until DC-014 merges. **The real DC-014 integration test must pass before DC-010 is closed.**
2. **Reserved blocks.** `getReservedBlocks(ownerId, fromUtc, toUtc) → ScheduleBlock[]` reads saved blocks (DC-015). Until DC-015 exists, it returns none. *To confirm with B.*
3. **Deadline sources.** The user's `due_at` and a DC-009 `deadline_candidate` from the user's own text both count as explicit deadlines. If they fall on **different local days** (in the user's timezone), the policy asks rather than picking one. If they fall on the same day at different times, for example "due 17:00" and "by tomorrow" (DC-009 reads that as 23:59), the earlier time is used and nothing is asked. *To confirm.*
4. **Duration precedence.** The task's `duration_minutes` field takes precedence over a duration found in the text. *To confirm.*
5. **Stated no time pressure.** A DC-009 `time_sensitive_consequence = false` backed by the user's own words ("no rush", "whenever") counts as rule 5. *To confirm.*
6. **Clarification questions.** These are returned with stable IDs (e.g. `urgency.duration`) and mirrored in the explanation. DC-002 `Classification` has no questions field, so storing them for DC-011's `ClarificationAnswer.question_id` needs a shared decision.
7. **Source.** `evidence_policy`, or `manual` when both dimensions are locked; in that case no AI call is made.
8. **Confirmations.** The rule 5 "no deadline / no time-sensitive consequence" confirmations have no column in DC-002. They are read as `false` until DC-011 stores clarification answers.

## Limitations
- DC-014 isn't merged yet: capacity is tested with mock availability in the agreed format, and live integration is pending (a closure gate).
- DC-015 isn't merged yet: no saved blocks are subtracted in production until `getReservedBlocks` is wired.
- DC-009's obligation word list doesn't include academic terms like "assessed" or "assignment". In Reference 1, importance still comes from the goal match. A small DC-009 follow-up could add these words.
- Explanations are English only.
- Rule 5 confirmations aren't persisted yet (DC-011). Until then, an unanswered urgency question stays `needs_clarification`, which is safe because it is never Q4.
