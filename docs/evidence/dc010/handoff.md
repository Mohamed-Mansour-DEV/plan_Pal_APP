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
| Status | Ready for review. **Closure gate:** rerun the real DC-014 integration test once DC-014 merges (agreed with B). |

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
| Outcome demonstration | `node docs/evidence/dc010/outcome-demo.mjs` | `outcome-demonstration.log` |

Expected counts:

- DC-010: **114 rule tests** + **13 service tests** = 127.
- Full suite: **0 failed**, 3 skipped (the live provider tests, which need a key). Passed ≈ the previous total (242 at DC-009 handoff) + 127 = 369.

`verification.json` holds the authoritative numbers for the verified commit.

`sandbox-precheck-2026-12-07.md` records an independent pre-check:

- a clean Linux run;
- mutation checks;
- **persistence against real PostgreSQL loaded with the team's migration 002** (15 checks): row written, DB constraints satisfied, history written only on change, stale on task / context / lock-flag / locked-value / availability change, `failed` state keeping locks, both-locked without AI call, owner scoping.

## Shared decisions (details in `docs/architecture/classification-policy.md`)
1. Availability interface agreed with B: `getAvailabilitySnapshot(ownerId, fromUtc, toUtc) → { owner_id, timezone, version, intervals }`. Until DC-014 merges, a read-only interim adapter reads the `availability` table.
2. Reserved blocks: saved `schedule_blocks` of other tasks are subtracted. Proposals are never subtracted. *To confirm with B (DC-015).*
3. If the `due_at` field and a date in the text fall on different local days, the policy asks; it never picks one. On the same day the earlier time is used. *To confirm.*
4. The task's `duration_minutes` field takes precedence over a duration found in the text. *To confirm.*
5. A stated "no rush" counts as "no time pressure stated". *To confirm.*
6. Clarification questions have stable IDs. DC-002 `Classification` has no field to persist them, so DC-011 needs a shared decision.
7. No public HTTP route in DC-010. Classification costs an AI call and Free must never trigger one. The service is for the classification job path, once entitlement gating exists.

## Limitations
- DC-014 isn't merged: capacity is verified with mock availability in the agreed format, and live integration is the closure gate.
- DC-015 isn't merged: saved blocks are read from `schedule_blocks`, but nothing writes them yet.
- Rule 5 confirmations ("no deadline", "no time-sensitive consequence") have no DB column until DC-011. Until then those tasks stay `needs_clarification`, which is safe because they are never Q4.
- DC-009's obligation word list lacks academic terms such as "assessed" or "assignment". In Reference 1, importance still comes from the goal match. A small DC-009 follow-up could add these words.
- Explanations are English only.
- No DC-010 DB test in the team's `test:*:db` harness yet. Persistence was verified on real PostgreSQL in the sandbox pre-check.

## Next steps
1. B reviews the PR and confirms shared decisions 2–5.
2. After DC-014 merges:
   - replace `readAvailabilitySnapshot` with DC-014's module;
   - rerun `policy-service.test.ts` against the real availability;
   - add the result to this folder;
   - close DC-010.
3. DC-011: persist clarification questions/answers and rule 5 confirmations.
