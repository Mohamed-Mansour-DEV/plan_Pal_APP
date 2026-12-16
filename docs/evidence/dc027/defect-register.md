# DC-027 defect register

Status: **the new specs have not been run yet.** Rows D-01 to D-05 come from reading the repository, not from a test run. After the first CI run, add one row per failing assertion and update the status column.

| ID | Found by | Severity | Finding | Status |
|---|---|---|---|---|
| D-01 | Review of branches | Blocker for sign-off | DC-023, DC-024, DC-025 and DC-026 are in open PRs, not in `main`. The ticket depends on them, so DC-027 can only be accepted on a branch that contains them (the `arda-dc-0xx` chain up to `arda-dc-028`, or `main` after those PRs merge). | Mitigated on `m-dc-027`: DC-026 (PR #38) and DC-025 (PR #39) were merged into it. Still open for `main`. |
| D-02 | Review of README | Low | The README says the API has no task, auth or provider services. `main` already has identity, tasks, classification, planner, apply and voice. The README is out of date. | Open |
| D-03 | Review of coverage | Gap | The stale-classification case (a title/notes/consequence edit marks a provider classification stale, and `clarify` then returns 409) needs a provider-classified task. That needs a plan/consent setup and a provider fixture that these specs do not build. It is covered by `npm run test:classification:db` (DC-011), not by a browser journey. | Open: add a live e2e once a provider fixture exists |
| D-04 | Review of evidence | Blocker for sign-off | There is no real (live-provider) voice evidence. `journey-voice-live.spec.ts` uses Chromium's fake microphone and a local transcription stand-in and says so. Real evidence goes in `live-voice-evidence.md` and is linked separately. | Open |
| D-05 | Review of specs | Check | `voice-live.spec.ts` looks for the heading "Voice capture" on `/voice`, while `command-live.spec.ts` (DC-023) uses "Type or speak a command" on the same route. On the integrated branch one of the two may fail. `journey-voice-live.spec.ts` follows the first. | Open: confirm on the integrated branch |

## Failure cases the new specs record

The specs add a `failure-case` annotation with the status the API actually returned, so the Playwright report lists them. Copy the observed values here after the first run.

| Case | Expected | Observed |
|---|---|---|
| Another account's task: GET, PATCH, priority, classify, clarify, schedule, delete | 404 for GET and priority, never 2xx, no data echoed, nothing changed | _fill after run_ |
| AI provider refuses classification | 4xx or 5xx, task and manual priority unchanged, manual edit and plan preview still work | _fill after run_ |
| Clarify on a task with no open questions | 422, nothing changed | _fill after run_ |
| Stale version on PATCH | 409, newer data kept | _fill after run_ |
| Stale plan on apply | covered by `plan-review-live.spec.ts` (DC-019): nothing saved, apply disabled | _already in the repo_ |
