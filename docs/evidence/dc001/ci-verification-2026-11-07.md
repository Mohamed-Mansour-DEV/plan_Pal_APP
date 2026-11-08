# DC-001 GitHub Actions verification — 7 November 2026

## Normal workflow

- Workflow: `PlanPal CI`
- Pull request: #3
- Workflow triggers: every push and pull request.
- Verification job: locked install, build, typecheck, lint, foundation tests, migration, seed, PostgreSQL integration tests and pinned Chromium E2E tests.
- PostgreSQL service: `postgres:18.6-alpine3.24` with an explicit health check.
- The initial normal run reported two successful checks in the authenticated GitHub pull-request UI. Each later review-fix commit must produce a new green run before merge; an older green run is not evidence for changed code.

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
- Final review-fix run URL: record the new GitHub Actions URL here after these changes are pushed and the job is green.

Do not treat the intentional red run as a product defect. Its purpose is to prove that a real failing test makes the CI job fail before restoring the normal passing path. Do not merge solely from this document: GitHub's current PR status and reviewer approval are the merge gate.
