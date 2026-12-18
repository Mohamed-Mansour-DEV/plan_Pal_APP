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

Urgency uses two kinds of time bound, resolved **independently** of each other:
- the **deadline**: the task's `due_at` or the text's `deadline_candidate`;
- the **consequence time**: when a verified time-sensitive consequence happens, for example "late fee **tomorrow**" on a task due next week. A consequence time is never turned into a deadline.

**Tying a date to the consequence** (`consequence-timing.ts`, PR #14 review rounds 2 and 3). A date is the consequence's time only when it describes the consequence itself:
1. Only the consequence's **own clause** counts. Clauses are split by DC-009's `clauseAround` at commas, sentence ends and contrast words.
2. Dates are found **in that clause's text** using DC-009's date grammar, as well as any provider date mention inside the clause. So "late fee tomorrow" is found even when the provider didn't list "tomorrow" as a separate date.
3. Inside that clause, **each date belongs to the event of its own part**. Parts are split at *and / or / but / so / because / whereas / while / then*. Temporal words such as *after / before / until* are not connectors, so "late fee after December 18" stays one event. A date in another part describes another event and isn't tied. There is one exception, because its meaning is clear: "<do it> **by** Friday **or** <consequence>" ties the consequence to that deadline, using DC-009's deadline-cue check.
4. A date is skipped if its part describes **another subject's event or obligation**, using DC-009's own patterns: "the office closes tomorrow", "the vendor must pay…". The consequence quote itself is removed before this check, so "a late fee applies from Friday" still counts.
5. Every date is resolved by DC-009's `resolveDatePhrase`. An ambiguous date ("late fee after 03/04") becomes a question, and urgency stays pending.

Examples:
- *"The office closes tomorrow, and you should submit the course form to avoid a late fee."* The fee's clause has no date, so the fee's time is unknown and urgency stays pending. It is **not** Q1 because of the office's date.
- *"I received the invoice today and a late fee applies on December 18."* The fee happens on December 18; "today" is when the invoice arrived. That gives Q2, not Q1.
- *"Submit the form by Friday or pay a late fee"*: the fee applies when the Friday deadline is missed, so it happens Friday.
- *"Pay rent tomorrow and avoid the late fee"*: the relationship is unclear, so no date is tied and the user is asked "By when do you need to act…?".

| Order | Condition | Result | Reason code |
|---|---|---|---|
| 1 | `urgent_lock` | the locked value, with a warning if it's locked "not urgent" but a deadline or consequence falls within the window | `urgency.locked`, `urgency.lock_conflicts_deadline` |
| – | **anything unresolved that could change urgency** (all are asked together): | unknown + the questions | |
| | · `due_at` and the text's date fall on different local days | | `urgency.deadline_conflict` |
| | · DC-009 couldn't resolve a date or deadline ("03/04", "is Friday the deadline?", two deadlines) | the DC-009 question itself | `urgency.timing_unresolved` |
| | · the user confirmed "no deadline", but one exists | | `urgency.conflict` |
| | · the user confirmed "no time-sensitive consequence", but one is described | | `urgency.conflict` |
| | · "no rush" in the text, but a deadline is within the window | | `urgency.conflict` |
| 2 / 4 | the deadline is passed or within the window, **or** the consequence happens within the window | true | `urgency.deadline_passed`, `urgency.deadline_within_window`, `urgency.time_sensitive_consequence` |
| 4 | a consequence is described but its time is unknown (and no deadline makes the task urgent already) | unknown + *"By when do you need to act to avoid that consequence?"* | `urgency.consequence_timing_unknown` |
| 3 | the earliest known bound is beyond the window, and the free minutes before it are ≤ the duration | true, with a **capacity warning** | `urgency.capacity_warning` |
| 3 | the same, with enough free time | false | `urgency.deadline_beyond_window` / `urgency.consequence_beyond_window` |
| 3 | availability couldn't be loaded | unknown + question | `urgency.capacity_unknown` |
| 3 | the duration is unknown and 15 ≤ free minutes ≤ 480 | unknown + *"How long will this take?"* | `urgency.duration_unknown` |
| 3 | the capacity check used a duration **from the text**, while DC-009 still asks about the duration, and 15 ≤ free minutes ≤ 480 | unknown + the DC-009 question | `urgency.duration_unresolved` |
| 5 | the user confirmed no deadline **and** no time-sensitive consequence | false | `urgency.no_time_pressure_confirmed` |
| 5 | the user's own text says there's no time pressure ("no rush", "whenever"), and no timing evidence contradicts it | false | `urgency.no_time_pressure_stated` |
| 6 | otherwise | unknown + *"Is there a date by which this must be done?"* | `urgency.unknown` |

**Questions.** A classified result never asks a question. DC-009's questions go **into** the policy:
- timing questions keep urgency pending, because the answer could change it;
- duration questions keep urgency pending only in the row above.

Other DC-009 questions (model suggestions, and duration questions that couldn't change the result) are returned as `follow_up_questions`. They never affect the stored classification. If the user has **locked** urgency, an unresolved date can't change it, so its question becomes a follow-up.

**Capacity:** the free minutes are the availability intervals clipped to `[now, bound)` (half-open), where the bound is the earliest known deadline or consequence time,, minus **other** tasks' saved blocks. The task's own block isn't subtracted, and plan proposals are never used, so there's no recursive loop. Durations are 15–480 minutes (DC-002). That means a task without a duration can still be decided when fewer than 15 or more than 480 minutes are free.

## Quadrant (4.5)
Q1 Do first · Q2 Schedule · Q3 Handle quickly · Q4 Consider later. If either dimension is unknown, the quadrant is `null` and the state is `needs_clarification`. **Unknown input never becomes Q4.** This is tested for every combination of importance and urgency evidence, and with 3,000 generated inputs (`invariants.test.ts`).

## Packaging

The policy is the workspace package `@plan-pal/domain` and is imported as `@plan-pal/domain/classification`. The API's `tsconfig` has `rootDir: src`, so a relative import from `apps/api` into `packages/` would not compile. Because of that, `apps/api` depends on the package, and its `prebuild`/`pretypecheck` scripts build it first. Tests import the TypeScript source directly through a Vitest alias and a `tsconfig.tests.json` `paths` entry, so they need no build step.

## Persistence and concurrency

`classifyTask` uses three short steps and never holds a transaction open while the provider call runs:

1. **Read** (each in its own transaction): the owner-scoped task, profile context, locks, availability, and saved blocks of *other* tasks.
2. **Decide**: the DC-009 provider call and the pure policy, with no database access.
3. **Save** (one transaction): lock the profile, then the task, then the classification row, and re-check:
   - the task `version`;
   - the availability version (`user_profiles.schedule_version`), but only when capacity decided urgency;
   - the profile `context_version`;
   - both locks: the lock flags **and** the locked values.
   If anything changed, the result is discarded as `stale` and nothing is written. Otherwise the `classifications` row is upserted. A `classification_history` snapshot `{previous, current}` is added only when `important`, `urgent`, `quadrant` or `state` changed.

**Lock order** is user_profiles → tasks → classifications. The profile row is locked with the team's own `lockProfile` helper, the same one task editing (`createTask`/`patchTask`) and profile editing use. All of them therefore lock in one order, and these transactions can't deadlock each other. `lock-order.test.ts` drives the real `patchTask` and the save, and checks that the orders match.

The row always satisfies the migration's own checks: `quadrant_boolean_invariant`, `classified` requires a quadrant, source and timestamp, and unresolved states have a `NULL` quadrant. This was verified against real PostgreSQL loaded with `db/migrations/002_dc002_contract_baseline.sql`; see the evidence folder.

**Interim availability adapter.** Until DC-014 merges, `readAvailabilitySnapshot` reads the existing `availability` table directly. It is read-only and returns the agreed shape, with `version = user_profiles.schedule_version`. Once DC-014 lands, it should be swapped for DC-014's module.

**No HTTP route in DC-010.** Classification costs an AI call. The Free tier must never trigger one, and entitlement and consent gating isn't built yet. `classifyTask` is therefore a service for the classification job path, not a public endpoint. Since DC-041 the provider adapter (`createAdapterFromEnv`) checks the task owner's AI-sharing consent before every call ([ai-consent.md](ai-consent.md)).

## Shared decisions

1. **Availability interface (agreed with B, 2026-12-07).** `getAvailabilitySnapshot(ownerId, fromUtc, toUtc) → { owner_id, timezone, version, intervals: Availability[] }`. DC-010 uses mock availability until DC-014 merges. **The real DC-014 integration test must pass before DC-010 is closed.**
2. **Reserved blocks.** `getReservedBlocks(ownerId, fromUtc, toUtc) → ScheduleBlock[]` reads saved blocks (DC-015). Until DC-015 exists, there are none. **Confirmed by B (PR #14 review):** only saved blocks of other tasks are subtracted.
3. **Deadline sources.** The user's `due_at` and a DC-009 `deadline_candidate` from the user's own text both count as explicit deadlines. If they fall on **different local days** (in the user's timezone), the policy asks rather than picking one. If they fall on the same day at different times, for example "due 17:00" and "by tomorrow" (DC-009 reads that as 23:59), the earlier time is used and nothing is asked. **Confirmed by B.**
4. **Duration precedence.** The task's `duration_minutes` field takes precedence over a duration found in the text. **Confirmed by B.**
5. **Stated no time pressure.** A DC-009 `time_sensitive_consequence = false` backed by the user's own words ("no rush", "whenever") counts as rule 5, **when the timing evidence agrees**: no unresolved date, no deadline within the window, no described consequence. **Confirmed by B** with that condition.
6. **Clarification questions.** These are returned with stable IDs (e.g. `urgency.duration`) and mirrored in the explanation. DC-002 `Classification` has no questions field, so storing them for DC-011's `ClarificationAnswer.question_id` needs a shared decision.
7. **Source.** `evidence_policy`, or `manual` when both dimensions are locked; in that case no AI call is made.
8. **Confirmations.** The rule 5 "no deadline / no time-sensitive consequence" confirmations have no column in DC-002. They are read as `false` until DC-011 stores clarification answers.

## Limitations
- DC-014 isn't merged yet: capacity is tested with mock availability in the agreed format, and live integration is pending (a closure gate).
- DC-015 isn't merged yet: no saved blocks are subtracted in production until `getReservedBlocks` is wired.
- DC-009's obligation word list doesn't include academic terms like "assessed" or "assignment". In Reference 1, importance still comes from the goal match. A small DC-009 follow-up could add these words.
- Explanations are English only.
- Rule 5 confirmations aren't persisted yet (DC-011). Until then, an unanswered urgency question stays `needs_clarification`, which is safe because it is never Q4.

## DC-011 follow-up

DC-011 stores what this policy needed from clarification: the open questions (with their stable ids) and the user's answers, including the rule 5 confirmations. It also adds the user's stated importance/urgency as policy input (`importance.user_answer`, `urgency.user_answer`) and the refresh time (`nextRefreshAt`). See `docs/architecture/classification-lifecycle.md`.
