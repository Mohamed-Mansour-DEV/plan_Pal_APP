# DC-047 handoff: observability and incident operation

Owner C, reviewer B. Base: DC-045 (`c-dc-045`, 1053506) merged with `main`
(a742a6d) and DC-044 (`c-dc-044`, ab0549c). Merge those two first.

## What exists

- Structured, content-free log lines with CloudWatch Embedded Metric Format.
- `X-Request-Id` from the web client through the API into the job and worker.
- Metrics: requests, errors, latency, queue lag/depth/dead letters, worker
  heartbeat, provider calls/latency/429/errors, database pool, crashes, synthetic.
- 13 alarm rules (`infra/observability/alarms.json`), SNS paging, a dashboard, a
  five-minute synthetic journey and the DC-045 worker service (Terraform).
- Runbook: `docs/runbooks/incidents.md`.

## Commands and results

Linux, Node 24.21.0, PostgreSQL 16 (CI uses 18). No real AI calls.

| Command | Result |
| --- | --- |
| `npm run build`, `typecheck`, `lint`, `contracts:check` | passed |
| `npm test` | 724 passed, 3 skipped |
| `npm run test:integration`, `test:identity`, `test:contracts` | 319, 68, 50 passed |
| `test:profile:db`, `tasks`, `classification`, `availability`, `schedule` | 10, 8, 23, 6, 7 passed |
| `test:planner:db`, `apply`, `commands`, `planner-race`, `identity` | 7, 21, 17, 40, 35 passed |
| `npm run test:contracts:db`, `test:jobs:db` | passed; 29 passed |
| `npm run test:e2e -- --workers=1` | 90 passed, 1 skipped |
| `npm run ops:drill` | passed (`drill-timeline.log`, `drill-processes.log`) |

The browser run used a local Chromium path override that is not committed.

## Drill: what it showed

Real API and worker processes, a local fake provider and a cuttable database
connection. Five rules fired on their own output: `provider-429`, `dead-letter`,
`worker-silent`, `synthetic-failure`, `api-server-errors`.

## Not done or not verified

- **Nothing is deployed, so no page was sent and no dashboard was viewed.**
- `terraform validate`/`test` were not run here; the new HCL is unchecked.
- CloudWatch's extraction of the metric lines is unverified until deployed.
- The other eight alarm rules were not triggered by the drill.
- Contacts in the runbook are blank; the owner must fill them in.
- Tracing is one shared ID in logs, not timed spans.
- No crash reporting from the web or mobile app; only API and worker. The web
  sends the ID but does not show it to the user. Mobile does not call the API yet.
- The synthetic journey does not sign in and does not pass through CloudFront.
