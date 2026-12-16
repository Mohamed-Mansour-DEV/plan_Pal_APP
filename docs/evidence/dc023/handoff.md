# DC-023 · Voice and typed command interaction

Owner A · Reviewer C · Local branch `arda-dc-023` · Base `2d7a9c612f3471930e9fa10666a2a41e048bc668`

[Verification](verification.json) records the tested code revision, file list, runtime, commands, results and logs. Inputs are Blueprint sections 3–8 and DC-002 v1 endpoints at the base revision, with DC-006, DC-019, DC-020, DC-021 and DC-022. No migration, schema, endpoint, package, token or environment changes. The test compiler uses the web project's JSX setting for the component test.

## Behavior

From Today, choose **Type or speak a command**. The existing /voice route accepts text even when speech is unavailable. Voice starts on request. The recording indicator, elapsed time, 30-second limit and transcription controls come from DC-020. Correct the transcript, then choose **Preview command** or press Enter. Shift+Enter adds a line.

The panel sends the text for interpretation, reads the profile timezone, and displays the action, target and relevant local dates. Edit title, notes, duration or deadline for task actions, or start and end for schedule changes. **Review changes** submits a complete replacement with the draft version. A separate **Confirm** executes the reviewed revision. Complete, reopen and unschedule use the resolved target. The plan action generates a proposal. **Review plan** opens the original proposal in DC-019, where Apply remains a separate decision.

## Acceptance evidence

[Browser scenarios](../../../tests/e2e/command-live.spec.ts) run against the built API and disposable PostgreSQL with local identity, interpretation and transcription fixtures. [Unit and component cases](../../../tests/foundation/command-panel.test.ts) check review states, field restrictions, deadline precision, block versions, late acknowledgement and ambiguous or missing local times.

| Criterion | Automated check | Visual evidence |
| --- | --- | --- |
| Review a recording | Fake microphone, corrected transcript sent to interpretation, preview discarded | Listening, transcript |
| Real create and correction | Edit title and duration, PATCH, confirm, SQL checks one row with the edited duration | Preview, done |
| Real scheduling and mobile | Edit both times at 390 px, verify UTC instants in SQL, page width and 48 px confirm target | Schedule |
| Cancel before execution | Escape restores input focus, zero confirmations or tasks. Pending interpretation aborts and late response is ignored | Preview before cancellation |
| Denied microphone and recovery | Denial focuses typing. Failed interpretation retains text and focus | Transcript shows the shared editor |
| Repeated confirmation | Two immediate clicks, lost response after commit, retry with identical key, one task | Done |
| Keyboard and clarification | Keyboard selects one duplicate and completes only that row. Unresolved input stays editable until another preview | Clarification |
| Plan | One proposal, existing review screen, zero automatic blocks | Browser assertions |

## Screenshots

- Listening · [1440 px](screenshots/listening-1440.png) · [768 px](screenshots/listening-768.png) · [390 px](screenshots/listening-390.png)
- Transcript · [1440 px](screenshots/transcript-1440.png) · [768 px](screenshots/transcript-768.png) · [390 px](screenshots/transcript-390.png)
- Preview · [1440 px](screenshots/preview-1440.png) · [768 px](screenshots/preview-768.png) · [390 px](screenshots/preview-390.png)
- Clarification · [1440 px](screenshots/clarification-1440.png) · [768 px](screenshots/clarification-768.png) · [390 px](screenshots/clarification-390.png)
- Schedule · [1440 px](screenshots/schedule-1440.png) · [768 px](screenshots/schedule-768.png) · [390 px](screenshots/schedule-390.png)
- Done · [1440 px](screenshots/done-1440.png) · [768 px](screenshots/done-768.png) · [390 px](screenshots/done-390.png)

## Shared decisions for review

- DC-012 is missing. Task fields stay inside command review. The existing manual Add task entry remains in the shell. This ticket supplies no general task editor.
- DC-020 hands its editable transcript to the same panel as typing. The recorder ignores a timeout result if cancellation occurred during cleanup. Existing audio handling and copy remain available.
- A null action without candidates requires corrected text and reinterpretation. Duplicate candidates use owned details for selection. Missing edits or times must be supplied before a replacement can be reviewed. Block-only targets use the planner's task lookup.
- Cancel or Escape abandons capture, interpretation or draft editing before confirmation. The server may retain a temporary draft until expiry. Once Confirm sends a write, aborting the browser request cannot guarantee rollback. The panel locks the action during confirmation and offers same-key retry after an uncertain result. The key lives in this mounted panel. Reloading loses the retry context.
- The plan link passes an opaque ID. The proposal is held in the account's in-memory query cache. A reload can return to plan generation because the contract has no proposal read endpoint.

## Limits and reproduction

No physical phone, live speech service, paid interpretation, screen reader or owner review was exercised. Chrome used synthetic microphone input and resized viewports. DC-041 consent, paid eligibility and funded automatic classification remain upstream work. Existing server allowlists still apply. No classification dispatch is added here.

Use Node and npm versions from the manifest, build before E2E and provide a loopback PostgreSQL DATABASE_URL. Set COMMAND_SCREENSHOT_DIR to this screenshots directory to regenerate images during the browser suite. The live stack uses disposable databases and a loopback provider. The three optional live classification cases remain disabled. Reviewer C should check the manual fallback boundary and the transition from confirmation to proposal review.
