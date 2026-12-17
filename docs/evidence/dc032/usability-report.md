# DC-032 usability report

> **Status: NOT RUN. No session has taken place yet, so both gates are NOT PASSED.**
> Everything in this file comes from real sessions only. Empty fields mean "did not happen". See [usability-test-plan.md](usability-test-plan.md).

| | |
| --- | --- |
| Observer | |
| Branch and commit tested | |
| Web address or machine | |
| Voice and commands switched on, with which model | |

## Sessions

| | P1 | P2 | P3 |
| --- | --- | --- | --- |
| Date and time | | | |
| Never used Plan Pal before (yes/no) | | | |
| Device and browser | | | |
| Journey A completed (yes/no) | | | |
| Journey A minutes | | | |
| Journey A hints given (minute and words) | | | |
| Journey A used Help (which guide) | | | |
| Journey B completed (yes/no) | | | |
| Journey B minutes | | | |
| Journey B hints given (minute and words) | | | |
| Journey B transcript needed correction (yes/no) | | | |
| Journey B used Help (which guide) | | | |
| Q1 why this time: answer, right/wrong | | | |
| Q2 not placed: answer, right/wrong | | | |
| Q3 classification texts: answers, right/wrong | | | |
| Q4 hardest part | | | |
| Q4 first change | | | |

## Gates

| Gate | Completed without help | Result |
| --- | --- | --- |
| Journey A, manual classification and planning | 0 of 0 | NOT RUN |
| Journey B, voice planning | 0 of 0 | NOT RUN |
| Explanations understood | 0 of 0 | NOT RUN |

## Findings from the sessions

| # | Person | What happened | Severity | Fix or ticket | Tested again |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

## Found while writing the help (not participant feedback)

These come from reading and running the product. They are not evidence for the gates. Watch for them in the sessions.

| # | Finding | Action |
| --- | --- | --- |
| W1 | A new account starts in UTC. A person who skips the time zone field plans at the wrong hours. | Named in step 1 of "Getting started" and in "Times look wrong". |
| W2 | There is no way to delete a task in the web app, but the answer to a "delete" command says "Open the task to delete it" (`apps/api/src/modules/commands/resolve.ts`). | Help says deleting is not available. The API text belongs to Group B: needs a decision. |
| W3 | Automatic priority is not connected to the API server, so no one can see its explanations in the app. | Help says "Not available yet". The explanations can only be tested on paper. |
| W4 | The same page is called "Schedule" on a computer and "Plan" in the phone tabs. | Help names both. |
| W5 | "due Friday" said on a Friday makes the app ask which Friday. | The help example uses "due in 3 days", and the question is explained. |
| W6 | On Schedule, opening "Move" right after "Add block", before the page has refreshed, can close the form that was just opened. | Seen once in an automated test. Not fixed here. |
