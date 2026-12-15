# SCRUM-24 / DC-018 — Manual weekly planner and agenda

Group A implementation (Ahmet). Reviewer: Group C. Dependencies DC-014 (availability) and DC-015 (schedule) are on main at `3c25683`. Frontend only: no API, migration or contract change. Command results and the blob SHA of every changed file are in [verification.json](verification.json); raw output is in `logs/`.

## Review follow-up (Group C, 14 Dec)

| Review item | Answer |
| --- | --- |
| 1. "Create/move/remove block through real API; reload persists" not proven | New `tests/e2e/planner-live.spec.ts` runs the planner against the **built API server** (`apps/api/dist/server.js`) and **PostgreSQL** (a fresh database, migrated by `scripts/db/migrate.mjs`), with no `/api` stand-in. It creates, moves and unschedules a block; after each step it reloads the page and reads `schedule_blocks` directly to check the saved times. It is part of `npm run test:e2e`, so CI runs it on its PostgreSQL service. Screenshots of each step: `screenshots/dc-018-live-*.png`. |
| 2. Screenshots missing | `screenshots/dc-018-planner-390.png`, `-768.png`, `-1440.png`. |
| Non-blocking: availability not in the loading gate | Fixed. Availability is now part of the gate in `PlannerPage.tsx`; a new e2e (`slow availability keeps the page loading…`) delays availability by 1.5 s and fails if "No availability this week." is ever drawn. |
| Non-blocking: evidence on Node 22 / Playwright 1.66 | All evidence was re-run on Node 24.21.0 and Playwright 1.65.0 (the repo pins), with the repository's own scripts. |
| Non-blocking: `explainError` maps English API text | Unchanged. Stable reason codes need an API change, so this is a shared decision with Group B, outside this ticket. |
| Non-blocking: 1 + N task requests | Unchanged (documented below). |

**How the live test handles sign-in.** The only part that is not real is the identity provider. The test starts a small local server that signs ES256 tokens and answers the three Supabase endpoints the API calls (JWKS, `/auth/v1/user`, `/rest/v1/rpc/planpal_session_active`). The API's own `SupabaseIdentity` verification runs unchanged, and the test checks that the API really called the provider. A real Supabase project cannot be used in CI without credentials.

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
- `tests/e2e/planner-live.spec.ts` — the real API and database run. Skipped locally when `DATABASE_URL` is not set; in CI a missing database fails it.
- `tests/e2e/live-stack.ts` — shared helper for live runs (also used by DC-019): local identity provider, fresh migrated database, the built API on its own free port, sign-in, and a DC-002 check of the API's responses. Each live spec has its own API and database, so specs can run in parallel.
- `docs/evidence/dc018/screenshots/` — the six screenshots above.

## Evidence

| Check | Result |
| --- | --- |
| Time and model unit tests (18) | pass. Includes week bounds equal to the API's `localWeekBounds` for 7 zones and every week of 2026, plus clock-change cases. |
| Real API and database (`planner-live.spec.ts`) | pass. Create, move and unschedule through the built API server on PostgreSQL 18; each step survives a reload and matches the `schedule_blocks` row; every planner response from the real API conforms to DC-002. |
| Whole repository (Node 24.21.0) | `npm run build`, `npm run typecheck`, `npm run lint` clean; `npm test` 505 passed, 3 skipped (the live AI provider test); `npm run test:e2e` 20 passed; `test:schedule:db` 7 and `test:availability:db` 6 passed. |
| E2E stand-in, 9 tests (`planner.spec.ts`) | pass. The 8 below plus the slow-availability test. Add availability, schedule, move, unschedule, reload persists; keyboard flow with focus handling; overlap and outside-availability refusals; window in use; deadline acknowledgment; change from another device; missing duration and other weeks; 390, 768 and 1440 px. |
| Contract | The e2e's API stand-in checks every request the page sends and every response it returns against the DC-002 contract (`createValidator`) and the test fails on any violation. |
| Mutation | Dropping other-week blocks, sending a stale schedule version, and making the week 8 days each fail the matching test. For the review follow-up: an identity provider that reports the session inactive fails the live test (API answers 401); a move that sends the old time fails the live test after the move; removing availability from the loading gate fails the slow-availability test. Code restored afterwards. |

The contract check found a real defect while this was written: the first version asked `GET /schedule` for a 100-year range, which the contract rejects (31 days at most). The page now asks for the visible week and reads blocks in other weeks from the task details.

## Limitations

- The detailed cases (conflicts, deadline, other device, keyboard, widths) still use the in-memory stand-in, checked against DC-002; the main create/move/unschedule/reload flow also runs on the real API and database.
- The live test signs in through a local identity provider, not a real Supabase project (see above).
- Local PostgreSQL was 18.7 on Windows; CI uses the `postgres:18.6-alpine3.24` service.
- The page makes 1 + N requests for tasks (`GET /tasks`, then `GET /tasks/{id}` per task, 50 per page), like the Matrix, because the list does not carry blocks.
- An availability window is one local day (from and to on one date). A window or block that crosses midnight is listed on the day it starts.
- Moving keeps the task's duration. Changing a length is done on the task, which DC-015 already resizes.
- Date and time fields are the browser's native inputs, so their look and the 12 or 24 hour format follow the device.
- "Build schedule" still links to `/plan`, the DC-019 placeholder.
- Jira status is set by the owner; Group C reviews.
