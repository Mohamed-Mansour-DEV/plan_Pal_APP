# DC-001 GitHub Actions verification — 7 November 2026

## Normal workflow

- Workflow: `PlanPal CI`
- Pull request: #3
- The initial normal run reported two successful checks in the authenticated GitHub pull-request UI.

## Deliberate failure proof

- Trigger commit: `c80e5d6` (`Verify CI rejects failing tests [ci-failure-proof]`)
- Expected mechanism: the commit-message marker enables `npm run test:intentional-failure` only for that run.
- Result: GitHub Actions recorded a failed job as required.
- Failed job: <https://github.com/Project-SENG/plan_Pal_APP/actions/runs/42397250973/job/128477171577?pr=3>

## Passing restoration

- Marker-free restoration commit: `0154ebb`
- Cross-platform migration checksum fix: `8227d04`
- The intentional failing test is excluded from all normal test configurations and executes only in the marked proof run.
- Final passing run URL: pending confirmation in the authenticated private-repository UI.

Do not treat the intentional red run as a product defect. Its purpose is to prove that a real failing test makes the CI job fail before restoring the normal passing path.
