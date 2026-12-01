# DC-002 handoff — 8 November 2026

Task: Machine-readable domain and API contract.
Implementer: Arda Fuat Gürel (B). Reviewer: A — Ahmet, GitHub boostrapper-ui, confirmed by Arda. Independent review is pending; implementation/testing completion is not reviewer approval.

## Input and branch

Upstream: reviewed DC-001 PR #3, erny-dc-001-completion at d62968c24b3b1469c2e6bc972d4bdc3861896d94. The upstream three review findings have been resolved and independently retested. Its live model gate remains SIMULATED — NOT LIVE VERIFIED; DC-002 makes no paid calls.

Branch: arda-dc-002-integration. Open this as a stacked PR against erny-dc-001-completion while PR #3 is unmerged, so reviewers see only DC-002 changes. Retarget to main after #3 merges and recheck the diff/CI. Do not merge this contract branch into the upstream branch directly.

Specification: supplied Execution Blueprint DC-002 acceptance and Sections 3–8, plus explicit list/job/consent/deletion additions and latest priority/list clarifications. All seven original source files were reviewed during preparation; their hashes are in the upstream source-review document. No independent upstream test package was supplied: the task-specific acceptance suite is implemented from the source criteria.

## Deliverables and acceptance

- packages/contracts: 77 JSON Schema 2020-12 definitions, shared validator/semantic rules and positive/negative examples.
- docs/architecture/api.yaml: OpenAPI 3.1 for 35 operations; error envelope, status/code mapping, ownership/auth boundaries, expected versions and idempotency/replay contract.
- db/migrations/002_dc002_contract_baseline.sql: follows upstream 001_dc001_baseline.sql; no existing migration edited. Reconcile numbering if another migration lands first.
- db/fixtures/dc002.sql: two synthetic owners, Q1–Q4, unresolved/stale data. Conflicting writes and stale updates are rejected in acceptance checks rather than inserted as valid application data.
- docs/architecture/endpoint-inventory.md and dc002-decisions.md: source coverage, domain choices and adapter limitations.
- Root workspace/lockfile and CI: kept upstream versions, added pinned validators and three explicit contract checks. JavaScript workspace typecheck is a syntax check; runtime tests validate schema/semantics.

## Actual verification

Fresh local Git clone of 68c68b667cace1910bba1e3d62ae0cb8ac66f09b, Node 24.21.0 / npm 11.19.0, PostgreSQL 18.6 on Windows:

| Command | Actual result |
|---|---|
| npm ci --no-fund | Passed with existing lockfile |
| npm run build | Passed: API, web and generated contracts |
| npm run typecheck | Passed: upstream TS + contract JS syntax |
| npm run lint | Passed |
| npm run contracts:check | Passed: 77 schemas / 35 operations |
| npm run test:contracts | Passed: 48 tests, including good/bad requests/responses and OpenAPI validation |
| npm run test:contracts:db | Passed: 39 actual PostgreSQL checks, including owner/quadrant/version/idempotency constraints and concurrent overlap/goal-limit races |

The database harness starts with an empty randomly named test DB, runs the actual unchanged DC-001 runner twice, verifies both recorded migration versions, then loads fixtures and executes invariant checks. The scratch database and clean checkout were removed. Credentials were supplied only through an ignored local environment and not copied into evidence. Machine-readable result: verification.json; DB details: database.json; actual command output: the adjacent .log files. The final handoff commit changes documentation/evidence only after the verified implementation commit.

Reproduce with npm ci, configure a loopback test DATABASE_URL outside Git, then npm run verify:contracts. The test role needs CREATEDB and extension permissions. Never load synthetic fixtures into production.

## Limits / next owner

These are contracts and persistence constraints, not implemented authenticated HTTP routes or a working planner/provider. Ownership authorization, Fastify 2020-12 compiler/response adapter wiring, scheduling policy services and live provider evaluation remain their named tickets. No product rules or thresholds were changed. Install reported 10 moderate dev-tool audit entries; no force upgrade was applied.

Ahmet / boostrapper-ui (reviewer A): review the API/schema coverage, error/idempotency semantics, ownership/quadrant constraints, migration ordering and test evidence, rerun the documented checks, and record acceptance or requested changes. GitHub CI for the published branch and reviewer approval are final handoff gates; local passes do not claim remote CI or independent approval before those occur.
