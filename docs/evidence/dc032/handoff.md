# SCRUM-37 / DC-032 — Usability and help

Group A (Ahmet). Reviewer: Group C. Frontend, tests and documents only: no API, migration, contract or design token change.

**This ticket is not complete.** The help part is delivered. The usability test with three real people has not taken place, so both usability gates are **not passed** ([usability-report.md](usability-report.md)).

## Acceptance

| Acceptance | State |
| --- | --- |
| At least 2 of 3 people complete each core journey without help | **NOT RUN.** The script, rules, gate and empty report are ready in [usability-test-plan.md](usability-test-plan.md). |
| Feedback is real | No feedback is recorded. Findings W1 to W6 in the report come from running the product and are marked as not participant feedback. |
| Help examples work | **Pass**, with a stand-in for the AI model. See "Evidence". |
| Classification and schedule explanations are understandable | Schedule reasons are explained in help. Automatic classification is not connected to the API server, so nobody can see its explanations in the app. The test plan asks about them on paper. **Not proven** until the sessions. |

## Behavior

- `/help` (was a placeholder) shows nine guides: getting started, tasks, priorities, scheduling by hand, plan suggestions, why a task was not placed, commands by text or voice, automatic priority, time zone.
- Search filters the guides. `/help#<guide>` opens that guide and moves focus to it.
- Paid and missing features are labelled. Automatic priority, deleting a task, contacting support and sending feedback are stated as not available.
- Today and Tasks link to "Getting started" when there are no tasks. This is the first screen after onboarding.

## Files

- `apps/web/src/features/help/`: `content.ts` (all text and the search), `HelpPage.tsx`, `help.css`.
- Shared files, additive: `RoutePage.tsx` (one route), `TasksPage.tsx` (one link in the empty state).
- `tests/foundation/help-content.test.ts`, `tests/fixtures/commands/help-examples.ts`, `tests/e2e/help-live.spec.ts`.

## Evidence

Results and file hashes are in [verification.json](verification.json), raw output in `logs/`, screenshots in `screenshots/`.

| Check | Result |
| --- | --- |
| Free guides on the built API and PostgreSQL | Pass. The test starts from the help links and uses the labels in the guides: profile, add, complete and undo, matrix, availability, schedule, move, unschedule, plan, not placed, apply. |
| All nine command examples on the built API and PostgreSQL | Pass. Each is typed on `/voice`, previewed and confirmed. The saved rows are checked. |
| Command examples on each day of the week | Pass. This check found that "due Friday" makes the app ask a question on a Friday, so the example was changed. |
| Labels | The quadrant names, the "Not placed" reasons and the recording limit in the help are compared with the code that shows them. Changing any of them in the help fails a test. |
| Whole repository | lint, typecheck and build pass; `npm test` 725 passed, 3 skipped; integration 319 passed; e2e 93 passed, 1 skipped (DC-028 real browser zoom, which needs `ACCEPTANCE_REAL_ZOOM`). |

## Limits

- The AI provider is a local stand-in. It returns the words a model should copy from each example. This does not show that the real model understands the sentences.
- No example was spoken. The examples were typed.
- The identity provider is local, as in every live spec.
- The DC-028 audit checks `/help` with the first guide open. With every guide open, only the width at 390 px is checked by a test.

## Next

1. Run the three sessions and fill in the report.
2. Fix high-impact findings in this branch and test them again.
3. Owner decisions: W2 (delete text in the API) and W3 (automatic priority is not connected).

Status change and merge are left to the owner.
