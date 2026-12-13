# DC-011 Handoff: Clarification, override and refresh lifecycle

| Field | Value |
|---|---|
| Ticket | DC-011 |
| Owner | C (Marie) |
| Reviewer | B |
| Dependencies | DC-010 (merged, PR #14, `47f3a7f`); DC-002 contracts (unchanged); DC-007/DC-008 profile and task routes |
| Downstream | DC-013 (live priority matrix: reads quadrants, contracts unchanged), DC-015 (saved blocks), DC-030/DC-044 (scheduling the daily job) |
| Branch | `feature/dc-011-classification-lifecycle` |
| Verified commit | see `verification.json` → `commit` |
| Policy version | `dc011-policy-2` (identical results for every DC-010 input; adds the user's stated answers) |
| Migration | `db/migrations/003_dc011_classification_lifecycle.sql` (additive: one table, two indexes) |
| Status | Review round 1 (B, PR #16 at `ebe6a78`) addressed: outdated evidence never looks current. Carried over: the DC-010 closure gate (real DC-014 integration test once DC-014 merges). |

## Review round 1 (B, PR #16 at `ebe6a78`)

| Finding | Fix | Proven by |
|---|---|---|
| After a title/notes/consequence edit, a priority lock or clarify call set `stale = false` while `evidence_outdated` stayed true, so a classification built from the **old** text looked current. | While the evidence is outdated, the policy is never run on it. A priority change applies the lock at once but keeps the classification `stale` (reason `lifecycle.awaiting_reclassification`), unless **both** dimensions are locked, when nothing depends on the evidence. Clarify returns `409 VERSION_CONFLICT` and changes nothing, and a text edit clears the old open questions. DC-010's next extraction makes it current again, respecting the locks. | `lifecycle.test.mjs` › "review PR #16" (3 tests): B's repro (lock → still stale; access and the daily job don't refresh it; both locked → current; unlock → stale; DC-010 → current with the lock kept), clarify → 409 with nothing changed, hand-prioritised tasks unaffected |

Both review tests **fail on `ebe6a78`** and pass now. Five separate deliberate breaks of the fix were each caught. CI also showed that the DC-002 database check pins the exact list of applied migrations, so `scripts/contracts/test-db.mjs` line 61 now also expects `003_dc011_classification_lifecycle.sql`.

## Outcome

The user can resolve uncertainty or override the classification, and later refreshes respect that decision.

- **Clarify** (`POST /tasks/{id}/clarify`): answers to the task's open questions become task fields (deadline, duration, goal) or stored answers. The deterministic policy then runs again. A needs-clarification task becomes a real quadrant, and no provider is called.
- **Priority** (`PATCH /tasks/{id}/priority`): importance and urgency are locked **independently**. `<dimension>_lock: false` returns that dimension to automatic.
- **Refresh**:
  - a deadline/duration/goal/status edit re-evaluates immediately;
  - context changes and stale classifications are refreshed on page access (`GET /tasks/{id}`, `GET /tasks`) and by the daily job;
  - an approaching deadline changes urgency **with an explanation** ("Updated automatically: Q2 Schedule → Q1 Do first.") and a history record;
  - locks are never overwritten.
- **History** is recorded for every change of outcome or locks, bounded to the newest 20 per task.
- **The calendar never moves**: no lifecycle path writes `schedule_blocks`.

## Deliverables

| Deliverable | Location |
|---|---|
| Classification lifecycle (endpoints, refresh, invalidation) | `apps/api/src/modules/domain/classification-lifecycle.ts` |
| Daily job | `apps/api/src/jobs/classification-refresh.ts`, `npm run jobs:classification:refresh` |
| History (bounded) and stored inputs | `apps/api/src/modules/domain/classifications.ts` (`recordClassificationChange`, `HISTORY_LIMIT = 20`, `saveInputsFromExtraction`); migration 003 |
| Answer grammar, refresh time, user answers in the policy | `packages/domain/classification/clarification.ts`, `refresh.ts`, `importance.ts`, `urgency.ts` |
| DC-010 service stores its policy inputs | `apps/api/src/modules/classification/policy-service.ts` (`applyAnswerOverrides`, inputs passed to the save) |
| Wiring (a few added lines in team files; nothing existing changed) | `tasks.ts` (edit hook, access refresh on detail and list), `app.ts` (routes); `scripts/contracts/test-db.mjs` line 61 expects migration 003 |
| Concurrency and lifecycle tests (PostgreSQL) | `tests/classification-db/lifecycle.test.mjs` (23), `vitest.classification-db.config.ts`, `npm run test:classification:db`, CI step |
| Rule tests | `tests/domain/classification/lifecycle-rules.test.ts` (25) |
| Design and shared decisions | `docs/architecture/classification-lifecycle.md` |
| Evidence | `docs/evidence/dc011/` (this folder) |

## Acceptance criteria → evidence

| Acceptance criterion | Verified by |
|---|---|
| Clarification transitions the task into a real quadrant | DB: "goal + 'no deadline' answers move a needs-clarification task to Q2…", "a deadline answer… → Q1", "the user's deadline replaces a conflicting deadline written in the text"; outcome demo step 1 |
| Locked importance survives deadline/context updates | DB: "locked importance survives a deadline change and a context change" (real `PATCH /tasks` and `PATCH /me`); outcome demo step 2 |
| Unlocking restores the policy | DB: "return to automatic: unlocking importance restores the policy decision", "a quadrant sets and locks both dimensions…; unlocking one hands it back"; outcome demo step 3 |
| Approaching deadline changes urgency with an explanation | DB: "an approaching deadline changes urgency, with a visible explanation and history record" (daily job), "opening the task list refreshes due classifications first…" (page access); rule tests › nextRefreshAt; outcome demo step 4 |
| Block times remain unchanged | DB: "a saved block keeps its times and version through priority, clarification, edits and refreshes" |
| Bounded history | DB: "keeps at most 20 change records per task, newest first" |
| Concurrency | DB › concurrency (4 tests): same-version races give exactly one 200 and one 409; job vs lock; an in-flight DC-010 provider result after a priority change is discarded |
| Owner isolation and validation | DB: 404 for another owner, 409 for a stale version, 422 for closed/invalid/duplicate answers and contradictory or empty priority changes; nothing changes on rejection |

## Test commands

```
npm run build --workspace @plan-pal/api
npm run typecheck
npm run lint
npm test
npx vitest run tests/domain/classification/lifecycle-rules.test.ts --reporter=verbose
node docs/evidence/dc011/outcome-demo.mjs
# PostgreSQL (CI, or locally with a loopback DATABASE_URL):
npm run db:migrate
npm run test:classification:db
npm run test:tasks:db
npm run test:profile:db
npm run jobs:classification:refresh
```

The actual results are in the `*.log` files and `verification.json` (written by `collect-evidence.ps1`), in the CI run for the PR, and in `sandbox-precheck-2026-12-12.md` (all PostgreSQL suites, plus a mutation check where every deliberate break was caught).

## Shared decisions (to record)

1. `expected_version` for clarify and priority is the **task** version; both endpoints increment it. Refreshes never do.
2. `clarifyTask` is marked `paid` in DC-002 but never calls a provider. Only provider-classified tasks have open questions.
3. A stated "important"/"urgent" answer is evidence, not a lock. Return-to-automatic removes locks only. Answers about dates in the old text are reset when the text is edited and re-extracted.
4. "none" to the deadline question also means nothing time-sensitive (rule 5).
5. Page access refresh on `GET /tasks` is bounded to 100 per request; the daily job covers the rest.
6. Scheduling the job is a deployment task (DC-030/DC-044).

Full text: `docs/architecture/classification-lifecycle.md`.

## Limitations

- After a title/notes/consequence edit, the classification stays `stale` until DC-010 extracts again (a lock on both dimensions makes it current). DC-011 doesn't trigger extraction.
- Answers use a fixed grammar (dates, minutes, goal id/title, important/urgent words), with no free-text interpretation.
- The PostgreSQL suites can't run on this laptop (no Docker). They run in CI and ran in the sandbox pre-check.
- DC-014/DC-015 aren't merged. Availability and saved blocks come through the DC-010 ports; the DC-010 closure gate still applies.
- Explanations are English only.

## Handoff fields

| Field | Value |
|---|---|
| What changed | 2 endpoints, the refresh job, history, the classification_inputs table, policy answers, and the edit/access hooks |
| Contracts changed | No (`git diff origin/main -- packages/contracts` is empty; logged as "Contracts unchanged") |
| Migration | 003, additive, reversible by dropping `classification_inputs` and the two indexes |
| New env vars | `CLASSIFICATION_REFRESH_LIMIT` (optional, job only, default 500) |
| New npm scripts | `test:classification:db`, `jobs:classification:refresh` (+ `pre` builds the domain package); `predev:api` builds the domain package |
| CI | two new steps after DC-008: lifecycle tests and one run of the refresh job |
| Risks | the page access refresh makes `GET /tasks` take the profile lock **only when something is due** |
| Follow-ups | DC-010 closure gate (DC-014); trigger DC-010 re-extraction after text edits; schedule the job (DC-030/DC-044) |
