# SCRUM-22 / DC-016 Automatic planning engine

Group B (Arda, one implementation session) prepared this change for Group A review. Branch arda-dc-016 starts at 56dd05939de11ec85dc6c6de400c3f59057a48b9 on arda-dc-015. The tested code is d24d088d728cf4b54536272d50f6668318ac9620. The integration owner manages the PR and reviewer outcome separately.

## Inputs and changes

- Plan Pal Complete Product Delivery Specification v1.0, sections 3-8 and DC-016. DC-002 contracts 0.1.0 at 13b0e5a, DC-010 classification, DC-014 availability and local week, DC-015 manual validation as included in the base.
- The domain planner returns a deterministic preview. POST /api/v1/plans accepts PlanCreate and returns 200 PlanProposal synchronously. The service takes the owner profile lock before timezone validation, locks open tasks then current classifications, reads availability and saved blocks, and checks each candidate with DC-015. The only planning output persisted is a ten-minute proposal. The existing profile helper initializes a missing profile and Inbox.
- See verification.json for changed paths and exact command exit codes. Vitest configs share domain source aliases so standalone API tests can load both packages. CI runs test:planner:db alongside test:schedule:db.
- Apply existing migrations 001, 002 and 003 in order. No new migration, dependency, UI, provider or contract changes. Screenshots and device checks do not apply.

## Reproduction and acceptance

Run the recorded commands at the repository root with a loopback PostgreSQL connection that can create disposable databases. The planner suite migrates its own database, injects HTTP requests with verified test identities and drops the database on teardown.

| Behavior | Evidence |
| --- | --- |
| Stable output and first fit | Domain fixtures 1-2 compare serialized bytes, including reversed input and the quadrant, deadline, creation and ID sort. With a ten-minute gap, protected blocks at 08:40-09:10 and 10:00-11:00 yield 30-minute starts at 08:00, 09:20 and 11:10 UTC, all at microsecond 1. |
| Explanations and scope | Fixture 3 checks missing priority, missing duration and each independent opt-in. DB tests 3, 4 and 6 cover omitted Q4, a stale automatic priority, missing duration, unclassified tasks and lack of windows. DB test 5 also shows that a manual priority (both dimensions locked) is still planned after a profile edit and a title edit mark it stale. |
| Feasibility | Fixtures 4-5 cover touching windows, clipped ranges, zero and nonzero gaps, past time, exact deadline equality and a miss by one microsecond. Fixture 7 and DB test 4 exercise the New York spring transition and Monday boundary. |
| Preservation and selection | Fixtures 1 and 6 cover locked auto, unlocked manual, default preservation and moves. DB tests 1 and 6 compare entire stored block rows and preview only selected unlocked auto changes. |
| Ownership, expiry and snapshots | DB tests 1-4 verify persisted inputs, clock, TTL, authentication, foreign IDs, malformed requests and immutable old snapshots after task and schedule changes. Test 7 queues two previews and an availability write behind the same owner lock and accepts either coherent snapshot. |

## Results

All eleven commands exited 0 (rerun at the commit in verification.json after the independent review; npm ci was not repeated). npm ci --no-fund --no-audit installed 261 packages and warned about the esbuild install script. Lint, typecheck and build passed. npm test passed 487 tests including seven planner fixtures. Three optional real-provider demos were skipped. The PostgreSQL suites passed 7 planner, 7 schedule, 6 availability, 23 classification and 8 task tests. DC-002 passed 39 database checks. Its generated evidence file was restored after the run.

## Open shared decisions and limitations

- A slot must fit one window. Touching windows stay separate, with no gap carried across their boundary. Ending exactly at the deadline is allowed as in DC-015. Confirm these interpretations with Group A. The default is DC-014's local ISO week, clipped at the injected current instant.
- Replan IDs permit replacements alongside ordinary unscheduled work. Only open tasks can be selected. Locked and manual blocks stay fixed. The preview names replacements in warnings and uses the task UUID as the proposal-local placement ID. Other tasks cannot use the old slot of a move that might be deselected. The greedy heuristic can therefore leave usable time empty.
- A classification is planned when it is classified, current (not stale, current context) or a manual priority with both dimensions locked. A both-locked quadrant does not depend on the task text or profile context, and DC-011 never refreshes manual rows, so treating it as stale would exclude it permanently. This needs a shared decision with the DC-011 owner if manual rows should instead be refreshed or re-confirmed.
- All owner blocks are considered and unchanged ones are returned, including outside the range and for completed tasks, so a proposal's unchanged_blocks grows with the owner's history. Returning only blocks that intersect the range (while still treating all of them as busy time) is a follow-up. Input versions cover all open tasks, intersecting availability, profile, context and schedule. DC-002 has no separate classification version. A background refresh alone may change priority without advancing a task version. Group A and DC-017 should agree how to recheck classification-only changes. The planner reads saved current classifications and excludes stale or context-mismatched ones without invoking a provider.
- DC-017 owns expiry and staleness rejection, revalidation, atomic Apply and replay. These tests show the stored snapshot diverging from current state. They do not exercise Apply. The service checks each placement separately under the owner lock. Large-owner throughput has not been measured.
