# DC-045 handoff: durable asynchronous AI processing

Owner C, reviewer B. Base `main` at 72649c3. Design: `docs/architecture/async-jobs.md`.

## Acceptance

| Criterion | Tests in `tests/jobs-db/queue.test.mjs` |
| --- | --- |
| Worker crash/replay produces one valid outcome | "worker crash and replay" |
| Stale context result ignored | "stale results never overwrite newer state" |
| Revoked consent / deleted user job never starts | "a job never starts after consent is revoked or the account is deleted" |
| Outage queues drain fairly | "drains a backlog in turns"; "runs one job per owner at a time" |
| Terminal failure visible | "backs off with growing delays, then fails visibly" |

## Commands and results

Linux, Node 24.21.0, PostgreSQL 16 (CI uses 18). No real AI calls.

| Command | Result |
| --- | --- |
| `npm run build`, `typecheck`, `lint`, `contracts:check` | passed |
| `npm test` | 711 passed, 3 skipped |
| `npm run test:identity`, `test:contracts` | 68 and 50 passed |
| `npm run test:integration` | 319 passed |
| `test:profile:db`, `test:tasks:db`, `test:classification:db`, `test:availability:db`, `test:schedule:db` | 10, 8, 23, 6, 7 passed |
| `test:planner:db`, `test:apply:db`, `test:commands:db`, `test:planner-race:db`, `test:identity:db` | 7, 21, 17, 40, 35 passed |
| `npm run test:contracts:db` | passed after adding 005 to its migration list |
| `npm run test:jobs:db` | 28 passed |
| `npm run test:e2e -- --workers=1` | 89 passed, 1 skipped, 1 failed (below) |

- Removing lease fencing, the consent check or fairness ordering each makes tests fail.
- A real worker process was killed with SIGKILL during a call to a local fake
  provider. A second worker finished the job: attempt 2, one history row. The
  lease expiry was forced instead of waited for.
- The failed browser test is `acceptance-keyboard-live`, "classification
  clarification" (focus after moving a task). Run 8 times each: 1 failure on this
  branch, 3 on unchanged `main`. It is unreliable already and is not changed here.
  The browser run used a local Chromium path override that is not committed.

## Not done or not verified

- No live AI provider, staging deployment, Windows run or mobile build.
- Users cannot grant AI consent until DC-041 merges, so today the feature works
  only with a consent row added directly in the database.
- No web button for "classify again"; the endpoint exists.
- No fault test with the database itself going down.
- DC-044's SQS queue is not used (see the design note).
- DC-040 and DC-041 touch some of the same files (`app.ts`, `server.ts`,
  `.env.example`, the migration list); expect small merge conflicts.
