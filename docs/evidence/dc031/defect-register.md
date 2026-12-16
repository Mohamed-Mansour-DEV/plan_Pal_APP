# DC-031 defect decisions

Every defect known at release-candidate time, with a class:

- **Critical**: an unresolved security, ownership, data-loss or core-flow defect (Section 12). Blocks release.
- **Blocks release**: not critical, but a Section 12 gate cannot pass until it is closed.
- **Accepted (owner)**: does not block a gate; the named owner keeps it open. Decisions marked *proposed* need reviewer A or the Product Owner to confirm.
- **Fixed**: closed in this ticket, with a test.

**Critical defects open: none found.** This covers what the suites listed in [verification.json](verification.json) exercise. It is not a proof that none exist.

## Found in DC-031

| ID | Finding | Class | Decision and evidence |
|---|---|---|---|
| D31-01 | Malformed JSON, an empty JSON body or an unsupported content type (for example `application/xml`) on any JSON route returned **500 `INTERNAL_ERROR`**. Fastify raises these as 4xx `FST_ERR_CTP_*` errors; the error handler did not map them. A client mistake looked like a server fault in the log and in error rates. | Fixed | `apps/api/src/app.ts` maps request-time `FST_ERR_CTP_*` 4xx errors to 422 `VALIDATION_ERROR`, the code the contract already uses for an invalid body (as DC-020 did for oversized uploads). `tests/foundation/trace-ids.test.ts`: the three cases fail with the fix reverted (3 failed, 13 passed) and pass with it. |
| D31-02 | Almost every API request ran `INSERT INTO user_profiles … ON CONFLICT DO NOTHING`. A BEFORE INSERT trigger fires before the conflict check, so the `profile_timezone` trigger (a `pg_timezone_names` scan) ran on each request even when the profile existed. It cost about 230 ms per request on the test machine. Every route that calls `lockProfile`, and the command draft insert, paid it. | Fixed | `ENSURE_PROFILE` in `apps/api/src/modules/domain/http.ts` inserts only when no row exists; `ON CONFLICT DO NOTHING` still covers two first requests racing. No schema, trigger or rule change. `tests/profile-db/ensure-profile.test.mjs` uses `EXPLAIN ANALYZE` trigger counts: none for an existing profile, one each (timezone, inbox) for a new one; a two-transaction race leaves one row. See [performance-sample.md](performance-sample.md) for the before and after numbers. |
| D31-03 | The task list page reads every task one by one: with 100 tasks the page made 106 API requests (100 × `GET /tasks/{id}`, 6 at a time). After D31-02 the list is ready in about 1.2 s on this machine. With the fix reverted it took 12.5 s ([baseline](performance/baseline.json)). Each request is a round trip, so the cost grows with task count and with network latency on a real deployment. | Accepted (owner A), *proposed* | Not a Section 12 threshold: local interactions and ordinary API p95 both pass. Re-measure on staging over the network. If it is slow there, make the list response carry what the page needs (a contract change, so a shared decision). |
| D31-04 | Request IDs are Fastify's default per-process counter (`req-1`, `req-2`, …). They are unique inside one process only. After a restart, or with two API instances, the same ID repeats. Logs can still be matched by ID plus timestamp, but not by ID alone. The ID is in the error body only, not in a response header. | Accepted (owner B), *proposed* | Every error class carries an ID that matches its access-log line (`tests/foundation/trace-ids.test.ts`, 15 error cases plus uniqueness within a process). Changing the ID format means changing the `Fastify({ logger: false })` call, which a DC-020 test pins. That needs a shared decision. One instance is planned for staging. |
| D31-05 | First development run of the performance spec (before D31-02, before the code commit; its log was not kept because it printed a test token; 106 requests at once, each about 340 ms): one browser `GET /tasks/{id}` failed with `ECONNRESET` at the Playwright route proxy. | Accepted (owner B), *proposed* | Not reproduced in the later performance runs or in the full e2e run (see verification.json). It may come from the test proxy (`route.fetch`), not the API. Watch it in staging logs. |
| D31-06 | On task page load, one of two duplicate `GET /me` and one of two `GET /tasks` requests is aborted by the browser (`net::ERR_ABORTED`). The page still loads correctly. | Accepted (owner A), *proposed* | Cosmetic: wasted requests, no user-visible effect. |
| D31-07 | Keyboard focus is sometimes lost after moving a task on the Matrix, so a keyboard user has to tab back from the top of the page. Seen intermittently in `acceptance-keyboard-live` (DC-028 code). Reported by C in the PR #44 review; C has a patch. | Blocks release (owner A) | Not a security or data issue, but the keyboard and accessibility gate in Section 12 cannot pass while it happens. Fix before release with C's patch, and keep `acceptance-keyboard-live` green on repeated runs. Not fixed in this ticket: DC-031 does not change DC-028 code. |

## Inherited from DC-025 to DC-030

| ID | Source | Finding | Class | Decision |
|---|---|---|---|---|
| I-01 | DC-027 D-01 | DC-023 to DC-026 (and now DC-027 to DC-030) are on stacked branches, not in `main`. | Blocks release | A release candidate must be a `main` commit (or tag) that contains them. This branch is a verification branch only. |
| I-02 | DC-025 report | Classification gate **NOT RUN**: holdout labels are not frozen (PO/CR approval missing), and no live holdout run is recorded. The label-reachability check says that, with the shipped code and the current labels, the gate cannot pass, whatever the model. | Blocks release | Owner C with PO/CR. |
| I-03 | DC-025 report, DC-027 D-04 | Voice gate **NOT RUN**: no 24 real spoken commands, no live provider voice evidence. | Blocks release | Owner C. |
| I-04 | DC-028 | Visual/usability gate not accepted: PO feedback and the three observed users are missing. | Blocks release | Owner A with PO/CR. |
| I-05 | DC-030 runbook §8 | No staging deployment: no URL, no clean setup from a fresh clone on a server, no live HTTPS voice smoke, no rollback rehearsal, no real Supabase sign-in. The local Compose rehearsal in this ticket does not replace them. | Blocks release | Owner C (DC-030), with the server and credential owners. |
| I-06 | Section 12 | The performance target must hold on the *documented staging setup*. This ticket measured a local machine only. | Blocks release | Owner B: rerun `release-performance-live` (or the same sample over HTTPS) against staging once I-05 is done. |
| I-07 | DC-027 D-06 | A block moved by hand from an automatic plan is saved as `source: manual` but `locked: false`. Is this intended? | Accepted (PO decision pending) | Not a safety issue: the planner keeps manual blocks in both cases. PO to confirm. |
| I-08 | DC-027 D-03 | The stale-classification case has no browser journey. `test:classification:db` covers it. | Accepted (owner C) | Add an e2e once a provider fixture exists. |
| I-09 | DC-027 D-02 | The README describes an older API. | Accepted (owner C) | Documentation only. |
| I-10 | DC-029 | Per-owner limits are kept in memory per instance. Voice is not retried (a product-text decision). | Accepted (owner B) | One instance on staging. DC-065 builds the shared ledger. |
| I-11 | DC-026 | Clock skew between API instances is not tested. | Accepted (owner B) | One instance on staging. |
