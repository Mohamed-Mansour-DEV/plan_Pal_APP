# DC-001 GitHub Actions verification — 7 November 2026

## Normal workflow

- Workflow: `PlanPal CI`
- Pull request: #3
- Workflow triggers: every push and pull request.
- Verification job: locked install, build, typecheck, lint, foundation tests, migration, seed, PostgreSQL integration tests and pinned Chromium E2E tests.
- PostgreSQL service: `postgres:18.6-alpine3.24` with an explicit health check.
- The reviewer independently observed two successful checks after locked install, build, typecheck, lint, 18 foundation tests and two Chrome E2E tests:
  - [Passing job 128479545283](https://github.com/Project-SENG/plan_Pal_APP/actions/runs/42398037147/job/128479545283?pr=3)
  - [Passing job 128479536947](https://github.com/Project-SENG/plan_Pal_APP/actions/runs/42398034390/job/128479536947?pr=3)
- Each later review-fix commit must produce a new green run before merge; an older green run is not evidence for changed code.

## Deliberate failure proof

- Trigger commit: `c80e5d6` (`Verify CI rejects failing tests [ci-failure-proof]`)
- Expected mechanism: the commit-message marker enables `npm run test:intentional-failure` only for that run.
- Result: GitHub Actions recorded a failed job as required.
- Failed job: <https://github.com/Project-SENG/plan_Pal_APP/actions/runs/42397250973/job/128477171577?pr=3>

## Passing restoration

- Marker-free restoration commit: `0154ebb`
- Cross-platform migration checksum fix: `8227d04`
- The intentional failing test is excluded from all normal test configurations and executes only in the marked proof run.
- Review follow-up: the database tools now load `.env`, the API pool handles background database errors, and this CI evidence no longer describes the observed failing proof as pending.
- The two independently observed passing job URLs are recorded above. Record the new review-fix job after it is green; the older jobs do not cover the later `.env` and disconnect-recovery changes.
- Local reproduction and the live PostgreSQL recovery scenario are recorded in the [8 November review-fix evidence](review-fix-verification-2026-11-08.md).

Do not treat the intentional red run as a product defect. Its purpose is to prove that a real failing test makes the CI job fail before restoring the normal passing path. Do not merge solely from this document: GitHub's current PR status and reviewer approval are the merge gate.
