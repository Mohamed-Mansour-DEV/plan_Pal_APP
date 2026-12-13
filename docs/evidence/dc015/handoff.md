# SCRUM-21 / DC-015 Transactional manual scheduling

Group B (Arda, one implementation session) prepared this change for review by Group A. The outcome is that manual scheduling, moves, duration changes and unscheduling preserve ownership and time invariants.

## Inputs and implementation

- Plan Pal Complete Product Delivery Specification v1.0, sections 3-8 and DC-015. Project-SENG/plan_Pal_APP branch arda-dc-015 starts at 0cb23ddd067637b7b396b89033b9277f8c51eb60 with DC-008 and DC-014. DC-002 contracts last changed at 13b0e5a. Tested code is 661915d801f1a9a35fbf98e00221f7392465d28d.
- See verification.json for changed paths and command results. The API registers GET/POST /api/v1/schedule and PATCH/DELETE /api/v1/schedule/{id}. Shared profile locking, range validation and version updates coordinate availability and scheduling. Task detail preserves block microseconds. Task PATCH resizes before classification refresh. Task DELETE removes the block and bumps the schedule version in the same transaction if a block existed.
- No migration changes. Apply 001, 002, 003 in order. No contract, dependency, UI, provider or visual changes. No screenshots or device checks apply.

## Demonstration and verification

Use the repo root and a loopback DATABASE_URL with permission to create disposable databases. Run npm run test:schedule:db, also registered in CI. The suite migrates a scratch PostgreSQL database, injects authenticated HTTP requests and removes the database on teardown.

| Test in tests/schedule-db/schedule.test.mjs | Observed result |
| --- | --- |
| 1. Concurrent writes | Two PostgreSQL sessions wait on the same owner row before release. Overlapping creates return 201 and 409. Adjacent blocks both fit. Competing moves return 200 and 409. The losing block stays unchanged. Each race advances the version once. |
| 2. Move and duration | Overlap, outside availability, crossing adjacent windows, duplicate task and mismatched length fail. Failed moves and task resizes preserve serialized task and block rows and schedule version. A valid resize changes both records and advances the schedule once. Each rejection asserts the rule that fired (overlap, containment, duration match). |
| 3. Deadline | Ending exactly at the deadline succeeds. Late placement and move require acknowledgment. Acknowledgment cannot override overlap or containment. A resize past the deadline rolls back. An acknowledged late block can be shortened through task PATCH; extending it past its acknowledged end is rejected. |
| 4. Ownership and versions | Foreign task and block writes return 404. Other owners cannot list the block. Stale task, schedule and block predicates return 409. Unlocking and unscheduling advance versions and the task survives. |
| 5. History and deletion | Completion and reopening preserve the exact block. An injected task deletion failure rolls back block removal and the version bump. Successful deletion removes both. |
| 6. Classification | A block committed between the capacity read and classification save causes a stale outcome. |
| 7. Resize race | A task duration change that extends a block races a new block in the freed slot, both waiting on the owner lock. Exactly one succeeds and the schedule version advances once. If the resize runs first, the create's schedule version is stale (VERSION_CONFLICT); if the create runs first, the resize fails the interval recheck under the lock (TIME_CONFLICT). Blocks never overlap. |

All commands in verification.json exited 0. The main suite passed 480 tests with 3 skipped. PostgreSQL passed 7 scheduling, 6 availability, 23 classification, 8 task and 39 contract checks. Logs use <repo> for the checkout. The DC-002 generated database report was restored. The initial failure-injection fixture had invalid SQL quoting, corrected before the final run. After the independent review, all commands were rerun at the commit named in verification.json.

## Decisions and remaining review

- Manual intervals are half-open and must fit entirely inside one window; a block cannot span two touching windows (DC-014 delete protection still treats any intersecting block as occupying a window). DC-016 should record a shared decision before treating touching windows as one slot. Exact adjacency is permitted by DC-015. Automatic planner gaps are outside this ticket. Only UTC instants are accepted.
- A placement requires a matching saved task duration. Resize through task PATCH. Its schema has no late acknowledgment, so a resize that newly ends after the deadline, or extends an acknowledged late block past its current end, returns TIME_CONFLICT. Resizing an acknowledged late block without moving its end later (for example shortening it) is allowed. A deadline-only edit leaves existing blocks in place, even when the new deadline makes a block late without acknowledgment; this needs a shared decision before DC-016/DC-018. Creating a manual block defaults to locked as in the API example. A lock-only edit preserves source and times. A no-op lock edit (same value) still succeeds and advances versions, as task PATCH does today; DC-002 says PATCH requires a real change, so both need the same follow-up.
- Completion history here means retaining the saved block across completion and reopening under DC-008 status semantics. No event table was added. Direct SQL outside the owner-lock protocol can bypass service validation.
- Identity and extraction are simulated. No live provider checks or external configuration are needed for these tests. npm ci reported nine moderate and one critical vulnerability. Dependency remediation needs separate review.
- No spec/contract conflict identified. Independent review remains with Group A. Next, the orchestrator can provide this branch and evidence for review and record the outcome.
