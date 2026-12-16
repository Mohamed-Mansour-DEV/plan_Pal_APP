# DC-037 handoff: native feature parity

Branch: m-dc-037 (stacked on arda-dc-036). Reviewer: C. Jira: SCRUM-71.

## What was built (apps/mobile)

| Area | Screen | What it does |
| --- | --- | --- |
| Today | app/(tabs)/index.tsx | Loads today's schedule blocks with task titles; Add task and Type a command buttons; empty and error states with retry. |
| Tasks | app/(tabs)/tasks.tsx | Live open-task list, reloads on focus. |
| Forms | app/task/new.tsx | Create task: title, notes, duration, with plain validation. |
| Details | app/task/[id].tsx | Edit, set priority quadrant, complete or reopen, two-step delete. Version conflicts are explained in plain words. |
| Matrix | app/(tabs)/matrix.tsx | Four quadrants plus a Needs a priority section, loaded from the API. |
| Planner | app/(tabs)/plan.tsx | Agenda grouped by day, Plan my week, proposal review (Keep or Skip per item), Apply selected, Discard, idempotency key, unplaced reasons, warnings. |
| Command panel | app/command.tsx | Type a command, review what was understood, answer clarification or pick the task, edit the title, then Confirm. Nothing changes before Confirm. |

Shared code: src/features/api (typed client over the identity session, shape-checked responses, plain-language errors), src/features/planner/time.ts, src/features/command/describe.ts, src/features/tasks/form.ts. Design tokens come only from docs/design/tokens.json.

## Checks run (actual results)

Local, on a copy of this branch (Node 22): npm ci; npm run typecheck clean; npx jest: 28 suites passed, 201 tests passed, 3 skipped (already skipped before this work); export:check passed.

GitHub Actions, PlanPal CI on m-dc-037: runs #280 to #283 (the last pushes, full tree) all green (verify, mobile, mobile-android). Earlier red runs on this branch are partial pushes made file by file through the web editor; they are not the final state.

Tests added: API client (tasks, planner, command calls, errors), planner time helpers, Plan screen, Command screen, Today screen, command descriptions.

## Screen-state checklist

| Screen | Loading | Empty | Error and retry | Success | Notes |
| --- | --- | --- | --- | --- | --- |
| Today | yes | yes | yes | yes | tested |
| Tasks | yes | yes | yes | yes | tested through navigation tests |
| New task | n/a | n/a | yes | yes | Add task disabled until title is set |
| Task detail | yes | n/a | yes (conflict, not found) | yes | delete needs a second tap |
| Matrix | yes | yes | yes | yes | |
| Plan | yes | yes | yes (stale or expired proposal) | yes | tested |
| Command | n/a | n/a | yes | yes | tested, including expired draft |

Text scaling: all text uses the shared components, which follow system font scaling; not yet checked on a device (see below).

## Not done here, owner action needed

1. Physical iOS and Android runs of every journey, and screenshots. This work was done from a cloud environment with no device or emulator.
2. Journeys against real services. All tests use a mocked API; no live backend was called.
3. Text scaling and screen reader check on real devices.
4. Voice input for commands belongs to DC-038 (PR #46) and is not part of this branch.
5. Public store publication remains an owner action.

## Known limits and follow-ups

- A plan produced from a command shows a message pointing to the Plan tab instead of opening the proposal.
- Applying a plan reloads the agenda instead of using the apply response.
- The planner window is a fixed 7 days.
- Matrix changes are made from task detail (no drag between quadrants).
- parseTitle allows 200 characters but the contract maximum is 120; tighten.
- The paid live-model check (verify:models) was not run.
