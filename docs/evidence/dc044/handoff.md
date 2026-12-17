# DC-044 — Infrastructure as code and production rehearsal

Owner: C. Reviewer: B. No application code, migration or contract changes. One existing file changes: `.dockerignore` keeps
`infra/terraform` (plans hold secrets) out of the images.

**This ticket is not complete.** The infrastructure code and the gated workflow are written. Nothing has been
created in AWS, so there is no rehearsal.

| Acceptance | State |
| --- | --- |
| Clean nonproduction provision works | **NOT RUN.** Needs an AWS account and the owner's approval of the cost. |
| Teardown documented | Written (runbook section 6). Not tried. |
| App secrets scoped | Written: one role per use. Not tried on AWS. |
| No engineer can accidentally trigger public release | Manual workflow, approval environment, production disabled by default. **The GitHub environment rules must still be set by the owner.** |
| Deployment outputs and costs enumerated | `infra/environments.md`. Costs are estimates to be confirmed. |

## Checks

| Check | Result |
| --- | --- |
| `terraform fmt`, `validate`, `test` (1.17.2, Windows, AWS mocked) | both folders valid; 5 passed, 0 failed |
| lint, typecheck, build | pass |
| `npm test`, including `tests/foundation/deploy-workflow.test.ts` | 716 passed, 3 skipped (local, Linux) |
| Integration and browser tests | not run: no application code changed |

## Needs an owner decision

AWS or another provider; who pays; region Frankfurt; which person is the approving product owner.
