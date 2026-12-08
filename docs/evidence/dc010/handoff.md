# DC-010 Handoff: Actual Eisenhower classifier

| Field | Value |
|---|---|
| Ticket | DC-010 |
| Owner | C (Marie) |
| Reviewer | B |
| Dependencies | DC-009 (merged, PR #12); DC-014 (**not merged**; mock availability in the agreed format, as agreed with B) |
| Downstream | DC-011 (clarification answers), DC-015 (saved blocks), scheduling |
| Branch | `feature/dc-010-eisenhower-classifier` |
| Verified commit | see `verification.json` → `commit` |
| Policy version | `dc010-policy-1` |
| Status | Review round 3 (B, PR #14 at f904f7d) addressed: each date is now tied to the event it describes, with a regression test for B's invoice example. Round 1 and 2 fixes were verified by B. **Closure gate:** run the real DC-014 integration test once DC-014 merges. |

## Review round 3 (B, PR #14 at `f904f7d`)

B verified the round-2 fixes: "late fee tomorrow" works without a separate date entry, and the office-closing date is no longer used as the fee date. One issue remained:

| Finding | Fix | Proven by |
|---|---|---|
| *"I received the invoice today and a late fee applies on December 18"* saved **Q1**, using "today" as the fee date. With only the December 18 date it saved Q2. | Inside the consequence's clause, **each date belongs to the event of its own part**. Parts split at *and / or / but / so / because / whereas / while / then*; temporal words like *after* don't split. "today" describes receiving the invoice, so the fee is December 18 → **Q2**. "<do it> **by** Friday **or** <fee>" stays tied to that deadline. Any other unclear relationship ties no date, so the user is asked "By when do you need to act…?". | `consequence-timing.test.ts` › round 3 (9 tests); `policy-service.test.ts` › round 3 (3 tests: B's case → Q2, B's control → the same Q2, unclear → asks) |

Every test for B's case and the unclear relationships **fails on `f904f7d`** and passes now; the rest are guards that pass on both.

## Review round 2 (B, PR #14 at `7f7c8fc`)

B verified the round-1 fixes for ambiguous deadlines and lock order. One issue remained in consequence timing:

| Finding | Fix | Proven by |
|---|---|---|
| A verified "late fee tomorrow" was missed when the provider omitted the separate date entry | `consequence-timing.ts` finds dates **in the consequence's own clause text**, using DC-009's date grammar and `resolveDatePhrase`, so it no longer depends on the provider listing the date | `consequence-timing.test.ts` › case 1 (6 tests); `policy-service.test.ts` › round 2 |
| A nearby, unrelated date gave a false Q1: *"The office closes tomorrow, and you should submit the course form to avoid a late fee."* | Only the consequence's own clause counts (DC-009's `clauseAround`). A date in a clause about another subject's event ("the office closes", "the vendor must pay") is never tied, even if that clause was quoted. An ambiguous date in the consequence clause becomes a question. | `consequence-timing.test.ts` › case 2 (6 tests) + ambiguous dates (2); `policy-service.test.ts` › round 2 (B's sentence with and without a due date, and with and without a provider date) |

Both reported cases **fail on `7f7c8fc`** (the fee is missed → pending; B's sentence → classified) and pass now. DC-009 change: `relations.ts` exports two existing patterns (`describesOtherEvent`, `isEventVerbPhrase`); its behaviour is unchanged.

## Review round 1 (B, PR #14 at `c06d830`)

| Finding | Fix | Proven by |
|---|---|---|
| A verified late fee tomorrow was ignored when the task has a later deadline | Consequence timing is resolved **independently** of the deadline. A consequence within 48h makes the task urgent. A described consequence with unknown timing keeps urgency **pending**, unless a deadline already makes the task urgent. The service passes DC-009's verified dates in the consequence field, or in the consequence's own sentence, as consequence times. | `policy-service.test.ts` › review PR #14 (5 tests); `policy-rules.test.ts` › Rule 4; invariants |
| The service could save Q1 while asking about "03/04" | DC-009's timing questions now go **into** the policy and keep urgency pending (`urgency.timing_unresolved`). A classified result never asks a question; non-blocking DC-009 questions are returned as `follow_up_questions`. Duration questions block only when capacity relied on a text duration that could change the answer. | `policy-service.test.ts` › review PR #14 (3 tests); `policy-rules.test.ts` › unresolved timing/duration; invariants |
| Deadlock risk: classification and task editing locked task and profile rows in opposite orders | The save now uses the team's `lockProfile` first. The order is user_profiles → tasks → classifications, the same as `createTask`/`patchTask` and profile editing. | `lock-order.test.ts` (drives the real `patchTask`) |

Each new regression test **failed on `c06d830`** and passes now (see `sandbox-precheck-2026-12-07.md`).

## Outcome
A sufficiently contextualised task is automatically placed in the correct Q1–Q4, with a visible reason. The user never selects "important" or "urgent".

- The policy is **deterministic**: pure functions, fixed `now`, no I/O. It implements Blueprint Section 4 exactly:
  - importance (4.3) and urgency (4.4) are decided **independently**;
  - the quadrant (4.5) is computed from those two values.
- Each result stores:
  - `important`, `urgent`, `quadrant`, `state`;
  - the DC-002 `evidence`, `evidence_refs` and unique `reason_codes`;
  - a plain-language `explanation` (≤2000 characters);
  - `policy_version`, `context_version` and `model_id`.
- **Unknown never becomes Q4.** Missing context gives `needs_clarification` with targeted questions, `quadrant = NULL` and `important`/`urgent = NULL`.
- **Contradictory evidence asks for clarification.** This covers high vs low impact, the `due_at` field vs a date in the text, a deadline vs a stated "no deadline", and a deadline within 48h vs "no rush".
- **Capacity pressure** uses the availability snapshot. Free minutes before the deadline are counted from now, minus saved blocks of *other* tasks. If they are ≤ the task's duration, the task is urgent with a capacity warning. That warning is never a promise that the task can be scheduled.
- A provider failure is stored as `state = failed` with no quadrant. It never erases a value the user locked.
- User locks always win and are never overwritten. If a lock flag **or** a locked value changes during classification, the result is discarded as `stale`. When both dimensions are locked, no AI call is made at all.
- If a task's due date and the date in its text fall on the same local day, there's no false conflict and the earlier time is used. Different days → a question.
- If availability changes between being read and the save, a capacity-based result is discarded as `stale`.

## Deliverables

| Deliverable | Location |
|---|---|
| `packages/domain/classification` (policy) | `types.ts`, `importance.ts`, `urgency.ts`, `capacity.ts`, `policy.ts`, `index.ts`; workspace package `@plan-pal/domain` |
| Classification service | `apps/api/src/modules/classification/policy-service.ts` (`classifyTask`) |
| Persistence (DC-002 tables) | `apps/api/src/modules/domain/classifications.ts` (`createClassificationPorts`, `saveClassification`) |
| Rule tests | `tests/domain/classification/` (`reference-examples`, `policy-rules`, `capacity`, `invariants`: 3,000 generated inputs) |
| Service tests | `tests/integration/classification/policy-service.test.ts` (real DC-009 adapter, scripted provider, mock availability, DC-002 schema validation) |
| Design documentation | `docs/architecture/classification-policy.md` |
| Evidence | `docs/evidence/dc010/` (this folder) |

## Acceptance criteria → evidence

| Acceptance criterion | Verified by |
|---|---|
| All six reference examples produce the specified states | `reference-examples.test.ts` (Reference 1–6); `outcome-demonstration.log` |
| No user flag selection required | `policy-rules.test.ts` › "no user flags needed" (Q1–Q4 from evidence only; locks all false) |
| Unknown input never silently becomes Q4 | `policy-rules.test.ts` 7×7 combination matrix; `invariants.test.ts` (3,000 generated inputs: Q4 only with an explicit basis for both dimensions); Reference 5; `policy-service.test.ts` (clarification and failure) |
| Contradictory evidence asks for clarification | `policy-rules.test.ts` › contradictions (importance, deadline field vs text, deadline vs "no deadline", "no rush" within 48h) |
| Goal-linked far-deadline task becomes Q2 | `policy-rules.test.ts` › goal-linked far deadline; Reference 2; `policy-service.test.ts` › Q2 via the availability interface |
| Integration with availability verified before closure | **Partly done.** Verified against the agreed `getAvailabilitySnapshot` interface with mock data (`policy-service.test.ts`, `capacity.test.ts`). **Pending:** the real DC-014 integration test, to run before closing. |

## Verification
Every log in this folder is real command output written by `collect-evidence.ps1`.

| Check | Command | Log |
|---|---|---|
| Clean install | `npm ci --no-fund` | `install.log` |
| Build domain package | `npm run build --workspace @plan-pal/domain` | `build-domain.log` |
| Typecheck | `npm run typecheck` | `typecheck.log` |
| Lint | `npm run lint` | `lint.log` |
| Full test suite | `npm test` | `tests.log` |
| DC-010 rule tests | `npx vitest run tests/domain --reporter=verbose` | `rule-tests.log` |
| Reference examples | `npx vitest run tests/domain/classification/reference-examples.test.ts --reporter=verbose` | `reference-examples.log` |
| Service tests | `npx vitest run tests/integration/classification/policy-service.test.ts --reporter=verbose` | `service-tests.log` |
| Lock order | `npx vitest run tests/integration/classification/lock-order.test.ts --reporter=verbose` | `lock-order.log` |
| Consequence timing | `npx vitest run tests/integration/classification/consequence-timing.test.ts --reporter=verbose` | `consequence-timing.log` |
| Outcome demonstration | `node docs/evidence/dc010/outcome-demo.mjs` | `outcome-demonstration.log` |

Expected counts:

- DC-010: **136 rule tests** + **29 service tests** + **2 lock-order tests** + **23 consequence-timing tests** = 190.
- Full suite: **0 failed**, 3 skipped (the live provider tests, which need a key). B measured 420 at `f904f7d`, so after this round expect 420 + 12 = **432**.

`verification.json` holds the authoritative numbers for the verified commit.

`sandbox-precheck-2026-12-07.md` records an independent pre-check:

- a clean Linux run;
- mutation checks;
- **persistence against real PostgreSQL loaded with the team's migration 002** (17 checks): row written, DB constraints satisfied, history written only on change, stale on task / context / lock-flag / locked-value / availability change, `failed` state keeping locks, both-locked without AI call, owner scoping, and both review cases as stored rows.

## Shared decisions (details in `docs/architecture/classification-policy.md`)
1. Availability interface agreed with B: `getAvailabilitySnapshot(ownerId, fromUtc, toUtc) → { owner_id, timezone, version, intervals }`. Until DC-014 merges, a read-only interim adapter reads the `availability` table.
2. Reserved blocks: only saved `schedule_blocks` of **other** tasks are subtracted; proposals never are. **Confirmed by B.**
3. If the `due_at` field and a date in the text fall on different local days, the policy asks. On the same day, the earlier time is used. **Confirmed by B.**
4. The task's `duration_minutes` field takes precedence over a duration found in the text. **Confirmed by B.**
5. A stated "no rush" means no time pressure **when the timing evidence agrees**: no unresolved date, no deadline within 48h, and no described consequence. **Confirmed by B**, with that condition, which is now implemented and tested.
6. Clarification questions have stable IDs. DC-002 `Classification` has no field to persist them, so DC-011 needs a shared decision.
7. No public HTTP route in DC-010. Classification costs an AI call and Free must never trigger one. The service is for the classification job path, once entitlement gating exists.

## Limitations
- DC-014 isn't merged: capacity is verified with mock availability in the agreed format, and live integration is the closure gate.
- DC-015 isn't merged: saved blocks are read from `schedule_blocks`, but nothing writes them yet.
- Rule 5 confirmations ("no deadline", "no time-sensitive consequence") have no DB column until DC-011. Until then those tasks stay `needs_clarification`, which is safe because they are never Q4.
- DC-009's obligation word list lacks academic terms such as "assessed" or "assignment". In Reference 1, importance still comes from the goal match. A small DC-009 follow-up could add these words.
- Explanations are English only.
- Consequence timing is conservative on purpose. A date is tied only to the event its own part describes, and never when that part is another subject's event. So "Registration closes tomorrow" or "Pay rent tomorrow and avoid the late fee" asks "By when do you need to act…?" instead of guessing. It never gives a false Q1, but a few such tasks need one answer from the user.
- No DC-010 DB test in the team's `test:*:db` harness yet. Persistence was verified on real PostgreSQL in the sandbox pre-check.

## Next steps
1. B re-reviews the fixes for round 1. Decisions 2–5 are already confirmed.
2. After DC-014 merges:
   - replace `readAvailabilitySnapshot` with DC-014's module;
   - rerun `policy-service.test.ts` against the real availability;
   - add the result to this folder;
   - close DC-010.
3. DC-011: persist clarification questions/answers and rule 5 confirmations.
