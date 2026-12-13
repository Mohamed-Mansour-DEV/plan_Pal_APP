# DC-011 sandbox pre-check (2026-12-12)

This was run before the branch was pushed, on a copy of `main` at `47f3a7f` (DC-010 merged) with the DC-011 changes applied.

**Environment:**
- Linux and Node 22.23.5. CI uses Node 24.21.0.
- A real PostgreSQL 19.0 server on loopback. CI uses `postgres:18.6`.

The team's own database tests (DC-007, DC-008) were run on the same server before and after the change. `docs/evidence/dc011/collect-evidence.ps1` writes the logs on Windows; this file records the pre-check only.

## Results

| Command | Result |
|---|---|
| `npm run build --workspace @plan-pal/api` (builds the domain package first) | exit 0 |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test` | **423 passed**, 3 skipped (426). `main` had 398 passed; the +25 are the new lifecycle rule tests |
| `npx vitest run tests/domain/classification/lifecycle-rules.test.ts` | **25 passed** |
| `npm run test:classification:db` (new, real PostgreSQL) | **20 passed** |
| `npm run test:tasks:db` (team, DC-008) | 8 passed: unchanged |
| `npm run test:profile:db` (team, DC-007) | 10 passed: unchanged |
| `npm run test:integration` (after `db:migrate` + `db:seed`, as in CI) | 265 passed |
| `npm run jobs:classification:refresh` | `{"examined":0,"changed":0,"unchanged":0,"skipped":0}`, exit 0. A missing or invalid configuration exits 1 and names the variable only |
| `node docs/evidence/dc011/outcome-demo.mjs` | ALL OUTCOME CHECKS PASSED |
| `classification-db` suite run 5 times in a row | 20/20 every time (no flaky timing) |

`npm run build` (all workspaces) and `npm run test:contracts:db` could not run in the sandbox, because `scripts/contracts/*` was not in the copied files. DC-011 changes nothing in `packages/contracts`. CI runs both.

## The 20 PostgreSQL tests

Clarification:
- goal + "no deadline" answers move a needs-clarification task to Q2, with the task updated and versioned
- a deadline answer (local date) makes the clarified task urgent → Q1
- the user's deadline replaces a conflicting deadline written in the text
- rejects closed questions, invalid answers, duplicates, stale versions and foreign tasks without changing anything

Locks:
- locked importance survives a deadline change and a context change
- return to automatic: unlocking importance restores the policy decision
- a quadrant sets and locks both dimensions (source manual); unlocking one hands it back to the policy
- rejects contradictory or empty priority changes

Refresh:
- an approaching deadline changes urgency, with a visible explanation and history record
- opening the task list refreshes due classifications first, so the quadrant filter is current
- a refresh that changes nothing writes no history; a task that is not due is not touched

Calendar: a saved block keeps its times and version through priority, clarification, edits and refreshes

History: keeps at most 20 change records per task, newest first

Evidence and plans:
- a text edit marks the evidence outdated: no deterministic refresh until a new extraction
- a text edit on a needs-clarification task marks it stale too
- a hand-prioritised task (no provider extraction) stays manual and never calls a provider

Concurrency:
- two priority changes with the same version: exactly one wins
- a clarification racing a task edit with the same version: exactly one wins
- the daily refresh racing a user lock never loses the lock
- a provider result that finishes after the user changed the priority is discarded (stale)

## Mutation check: do the tests catch real mistakes?

Each line below was broken on purpose, one at a time, and the PostgreSQL suite was re-run. **Every break was caught.** Two breaks first survived; they led to the "conflicting deadline written in the text" and "needs-clarification task marks it stale" tests.

| Deliberate break | Failing tests |
|---|---|
| history not recorded | 3 |
| `*_lock: false` (return to automatic) ignored | 4 |
| automatic change not announced in the explanation | 1 |
| text edit doesn't mark the classification stale | 1 |
| priority without the `expected_version` check | 2 |
| a question that isn't open is accepted | 1 |
| the user's deadline doesn't replace the text's deadline | 1 |
| the policy ignores locks | 6 |
| "none" to the deadline doesn't also mean "nothing time-sensitive" | 1 |
| the task list doesn't refresh on access | 1 |
| priority doesn't increment the task version (in-flight AI result would win) | 3 |
| refresh ignores outdated evidence | 2 |
| list refresh not limited to the owner | 1 |

## Review round 1 re-check (2026-12-13, after B's review of `ebe6a78`)

| Command | Result |
|---|---|
| `npm run build --workspace @plan-pal/api`, `npm run typecheck`, `npm run lint` | exit 0 |
| `npm test` | 423 passed, 3 skipped (sandbox count; CI and Windows include more suites) |
| `npm run test:classification:db` | **23 passed** (20 + 3 review tests), 5 runs in a row |
| `npm run test:integration` / `test:tasks:db` / `test:profile:db` | 265 / 8 / 10 passed |
| `npm run jobs:classification:refresh` | exit 0 |
| the 3 review tests on the code at `ebe6a78` | **2 failed** (B's repro and clarify after a text edit); the hand-prioritised guard passes on both |

Deliberate breaks of the fix, each caught: no outdated guard in `evaluate` (1 failing), outdated result marked current (1), clarify accepted after a text edit (1), `persist` ignoring `stale` (1), old questions kept on a text edit (1).
