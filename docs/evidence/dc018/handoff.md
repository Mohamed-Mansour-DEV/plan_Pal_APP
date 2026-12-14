# SCRUM-24 / DC-018 — Manual weekly planner and agenda

Group A implementation (Ahmet). Reviewer: Group C. Dependencies DC-014 (availability) and DC-015 (schedule) are on main at `3c25683`. Frontend only: no API, migration or contract change. Command results and the blob SHA of every changed file are in [verification.json](verification.json); raw output is in `logs/`.

## Behavior

`/schedule` is now the planner (it was an empty placeholder). Everything is shown in the profile time zone, labelled with its UTC offset, and the page links to the profile to change it.

- **Availability editor.** Add a window (date, from, to) and remove one. A window that still holds a block cannot be removed: the API's refusal is shown as "Unschedule it first".
- **Week agenda.** Seven day columns on desktop, one stacked agenda per day at 1000 px and below. Each day lists its availability and its blocks. Previous, This week and Next week move the view. A block is listed on the local day it starts.
- **Unscheduled list.** Every task without a block. "Schedule" opens a form (date, start time). The end is start plus the task duration, shown before saving. A task without a duration shows "No duration yet" and a "Set duration" link to the task page. There is no AI or upgrade text.
- **Move and unschedule.** "Move" opens the same form for an existing block. "Unschedule" returns the task to the list.
- **Deadline warning.** A block that would end after the due date shows the warning and needs an explicit tick ("Schedule it anyway"), which sends `late_acknowledged`. Blocks that already end after their deadline carry an "After deadline" tag.
- **No orphan task.** A task whose block is in another week is listed under "Scheduled in other weeks" (with Move and Unschedule), so it never appears unscheduled. A block whose task is missing is still listed.
- **Readable errors.** Each failure is shown next to the form that caused it. Known API messages (overlap, outside availability, deadline, duration, window in use, overlapping window) are rewritten in plain words. A version conflict or a missing item reloads the planner and says so. Nothing reports success before the API answers.
- **Keyboard and phone.** No drag-and-drop exists; every action is a button or a form. Opening a form moves focus into it and closing it returns focus to the button that opened it. Date and time fields are native inputs.
- **Clock changes.** A local time that does not exist, or happens twice, on a clock-change date is refused with an explanation instead of guessing. Week bounds use the same rules as the API.

## Files

- `apps/web/src/features/planner/` — `PlannerPage.tsx`, `model.ts` (pure logic), `time.ts` (pure time zone helpers, same week bounds as `apps/api/.../time.ts`), `planner.css`.
- `apps/web/src/features/RoutePage.tsx` — `/schedule` renders the planner.
- `apps/web/src/features/identity/session.ts` — **shared file, additive change.** A failed request now throws `ApiError` (same generic `message` as before, plus `status`, `code` and the server's `detail`). Nothing that reads `error.message` changes. The planner needs the server's reason to make conflicts readable.
- `tests/foundation/planner-time.test.ts`, `tests/foundation/planner-model.test.ts`, `tests/e2e/planner.spec.ts`.

## Evidence

| Check | Result |
| --- | --- |
| Time and model unit tests (18) | pass. Includes week bounds equal to the API's `localWeekBounds` for 7 zones and every week of 2026, plus clock-change cases. |
| E2E, 8 tests (`planner.spec.ts`) | pass. Add availability, schedule, move, unschedule, reload persists; keyboard flow with focus handling; overlap and outside-availability refusals; window in use; deadline acknowledgment; change from another device; missing duration and other weeks; 390, 768 and 1440 px. |
| Contract | The e2e's API stand-in checks every request the page sends and every response it returns against the DC-002 contract (`createValidator`) and the test fails on any violation. |
| Mutation | Dropping other-week blocks, sending a stale schedule version, and making the week 8 days each fail the matching test. Code restored afterwards. |
| Types and lint | `tsc` clean; eslint clean on the changed files. |

The contract check found a real defect while this was written: the first version asked `GET /schedule` for a 100-year range, which the contract rejects (31 days at most). The page now asks for the visible week and reads blocks in other weeks from the task details.

## Limitations

- The e2e stands in for the API with an in-memory copy of DC-014/DC-015's rules, checked against the DC-002 contract. No run against the real server and database was done, so "reload persists" is proven against the stand-in.
- Not run locally: the repo's own `npm test`, `npm run build`, whole-repo lint and the PostgreSQL suites. CI runs them.
- Screenshots are not attached (the tooling used cannot push binaries). Running the e2e with `PLANNER_SCREENSHOT_DIR=<dir>` writes `dc-018-planner-390|768|1440.png`.
- The page makes 1 + N requests for tasks (`GET /tasks`, then `GET /tasks/{id}` per task, 50 per page), like the Matrix, because the list does not carry blocks.
- An availability window is one local day (from and to on one date). A window or block that crosses midnight is listed on the day it starts.
- Moving keeps the task's duration. Changing a length is done on the task, which DC-015 already resizes.
- Date and time fields are the browser's native inputs, so their look and the 12 or 24 hour format follow the device.
- "Build schedule" still links to `/plan`, the DC-019 placeholder.
- Jira status is set by the owner; Group C reviews.
