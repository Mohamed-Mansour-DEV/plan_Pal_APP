# DC-031 release-quality report

**Release decision: BLOCKED.** Section 12 gates are still open: classification, voice, visual/usability, and the staging part of reliability/operations. This ticket found **no critical defect** in the scope its suites cover. It fixed two defects (D31-01, D31-02). Everything measurable locally passes. Nothing here claims a staging or live-provider result.

Measured commit: `7a1d7db009a420be239cb4bbb5be8b07ae549d48` on `arda-dc-031`. Base: `da326e6`, which is `m-dc-027` (DC-023 to DC-028) with `arda-dc-029` and `c-dc-030` merged. This is a verification branch, not a release candidate (I-01). Date: 2026-12-16.

Gate words used: **PASS** (measured here and met), **FAIL** (measured and missed), **NOT MEASURABLE** (cannot be measured in this environment). An unmet gate blocks release whatever the reason. A NOT MEASURABLE gate blocks release too.

## Release decision record (Section 12)

```text
Candidate tag / commit: none. Verification branch arda-dc-031 at 7a1d7db; not on main (I-01).
Functional gate: NOT DECIDED HERE. Automated: 757 unit, 319 integration, 182 DB-suite tests, 39 DC-002 DB checks, 90 e2e passed.
  Real-microphone voice and live classification are unproven (I-02, I-03), so the functional gate cannot pass yet.
Classification gate: NOT RUN (DC-025 report: labels not frozen, no holdout run). BLOCKS.
Voice gate: NOT RUN (no 24 real spoken commands, no live voice evidence). BLOCKS.
Planner gate: PASS on automated suites: planner-db 7, planner-race-db 40, apply-db 21, schedule-db 7, plus the DC-026 properties in npm test.
Visual/usability gate: NOT ACCEPTED (DC-028: PO feedback and observed users missing). BLOCKS.
Reliability/operations gate: PARTIAL. See the table below. The staging items are NOT MEASURABLE. BLOCKS.
Unresolved noncritical issues and accepted impact: defect-register.md (D31-03 to D31-06, I-07 to I-11). D31-07 (Matrix keyboard focus, owner A) was added after review and blocks release until fixed.
Actual PO/CR review outcome: none yet. Reviewer A has not reviewed this ticket.
Release decision and date: BLOCKED, 2026-12-16.
```

## Reliability and operations gate, item by item

| Section 12 item | Status | Evidence |
|---|---|---|
| No unresolved critical security, ownership, data-loss or core-flow defect | **PASS** (within the tested scope) | [defect-register.md](defect-register.md): 0 critical open. Two defects found and fixed. Ownership and concurrency suites re-run (below). |
| Performance on the documented staging setup: UI < 200 ms; ordinary API p95 < 800 ms over ≥ 30 requests with 100 tasks; model latency separate | **Local: PASS. Staging: NOT MEASURABLE → BLOCKS** | [performance-sample.md](performance-sample.md). Worst operation p95 27.2 ms (30 samples per operation, 360 per run, 3 runs). Worst UI interaction p95 73.7 ms; worst Event Timing 56 ms. Provider stand-in reported separately. Real model latency not measured. |
| Model/transcription: visible progress, 20 s server timeout, bounded retries, no indefinite spinner; retries keep input, no duplicate writes | **PASS** (stand-ins only) | Re-run, not changed: DC-029 `security-hardening.test.ts` (one 20 s deadline, at most one retry) in `npm test`; `test:security:db` test 1 (hung provider: 2 attempts, then 503, no draft); `test:commands:db` (a confirmed command is created once and replayed on retry); e2e `voice.spec.ts`, `command-live.spec.ts`, `tasks-live.spec.ts` (cancel, retry once, kept draft, no duplicate capture). No live provider. |
| Tests run against real test PostgreSQL, isolated from live users | **PASS** | Every DB suite and live e2e spec creates and drops its own database on a loopback PostgreSQL 18.6. No staging or production database was touched. |
| Fresh setup, migration, restart persistence, backup/restore | **Local Compose rehearsal: PASS. Staging: NOT MEASURABLE → BLOCKS** | [compose-rehearsal.log](logs/compose-rehearsal.log) (see below). |
| Live HTTPS voice smoke | **NOT MEASURABLE → BLOCKS** | No staging origin and no authorized provider key. `smoke.sh` itself prints "microphone must still be checked by hand". |
| Release commit, deployed version, runbook, credential ownership documented; no credentials in handoff files | **PARTIAL → BLOCKS** | Runbook `docs/runbooks/staging.md` exists. No deployed version and no release commit on `main`. The evidence files were scanned: no credential, connection string or token (test JWTs in Playwright failure output replaced with `<test-jwt>`). |

## Ownership and concurrency suites re-run

All at `7a1d7db`, on disposable loopback databases ([verification.json](verification.json) has the full list):

| Suite | What it proves | Result |
|---|---|---|
| `test:identity:db` | Per-owner isolation of every resource and reference | 35 passed |
| `test:security:db` | Foreign-ID sweep (16 operations × 3 ID forms give the same 404 as a missing ID), auth expiry, revocation and outage, no private data in logs | 5 passed |
| `test:planner-race:db` | Conflicting concurrent planner writes cannot both commit, in both orders; unsynchronized rounds | 40 passed |
| `test:apply:db` | Stale and expired plan apply is atomic | 21 passed |
| `test:commands:db` | Confirmation creates once and replays; concurrent retries serialize; foreign, stale and expired drafts write nothing | 17 passed |
| `test:contracts:db` | DC-002 constraints, including the two-transaction overlap and goal-limit races | 39 checks passed |
| `test:profile:db` | Profiles, plus the new D31-02 test (trigger counts, a race for the first profile) | 13 passed |
| e2e `journey-isolation-live.spec.ts` | Another account's task through the real UI and API | passed (in the 90) |

## Errors carry request IDs

`tests/foundation/trace-ids.test.ts` sends one request per error class the API produces: 401 missing or rejected token, 403 foreign origin, 404 unknown route, 404 foreign or missing resource, 422 contract validation, ownership field, too deep, over the body cap, malformed JSON, empty JSON body, unsupported content type, 409 stale version, 503 data service missing, 500 unexpected fault. Each response body carries `error.requestId`, and it matches the `request_id` of that request's access-log line. IDs are unique within a process (20 requests, 20 IDs). The Compose rehearsal shows the same over HTTPS through Caddy: the 401 body `requestId: "req-6"` matches the API's access-log line `request_id: "req-6"`. Limit: D31-04 (IDs repeat across restarts and instances).

While writing this test, 3 of the 15 cases returned 500 `INTERNAL_ERROR` (D31-01). With the fix reverted: 3 failed, 13 passed ([log](logs/trace-ids-fix-reverted.log)). With the fix: 16 passed ([log](logs/trace-ids.log)).

## Setup and backup (DC-030 scripts), local Compose rehearsal

Docker 29.10.1, Compose v5.8.1. Project `planpal-dc031`; host ports 8080/8443 through a local override ([compose/override.yaml](compose/override.yaml)), because the server ports 80/443 are not for a laptop. `STAGING_DOMAIN=localhost`, so Caddy issued its own local certificate. Supabase values are placeholders (no project). The env file, with a generated password, was never recorded. Script: [compose/rehearse.sh](compose/rehearse.sh).

| Step | Result |
|---|---|
| `compose config` with `infra/staging.env.example` unfilled, and with no env file | Refused: required variables missing (by design) ([log](logs/compose-config.log)) |
| `compose config` with every variable filled | valid (exit 0) |
| `build` at `7a1d7db` | exit 0, 84 s (api and web images) |
| `up -d` on fresh volumes | migrate applied 001–003, then exited 0; api healthy after 18 s |
| `infra/scripts/smoke.sh https://localhost:8443` | `/health/live -> 200`, `/health/ready -> 200`, PASS |
| HTTPS routes | `/` 200, `/tasks` 200 (SPA), `/api/v1/tasks` 401 with `requestId`, foreign origin 403 |
| Second migrate run | "Already applied", exit 0 |
| Restart persistence | A task written with psql (sign-in needs a real Supabase) was still there after `restart api postgres`. Ready 200. |
| `backup.sh` (runbook §5, as the calling user) | `backup ok … (19 tables)` |
| `restore-verify.sh` (runbook §6) | checksums OK, `PASS: 19 tables match` |
| Corrupted dump (one byte appended) | checksum mismatch, exit 1 (expected) |
| Teardown | `down -v`; local backups deleted |

What the rehearsal does **not** cover: a Linux server, a real domain and certificate, real Supabase sign-in, sign-in → create → restart through the UI, file modes on a Linux host (Docker Desktop on Windows shows `rw-r--r--` for the backup files, so the `umask 077` intent could not be checked), rollback, and the HTTPS microphone test. Two workarounds were needed on Windows only. Git Bash rewrote container paths, so the script sets `MSYS_NO_PATHCONV=1`. Windows curl (schannel) cannot run a revocation check for Caddy's local CA, so a test-only wrapper passes `--ssl-no-revoke --cacert <caddy local root>` ([compose/curl-wrapper.sh](compose/curl-wrapper.sh)). `smoke.sh` is unchanged.

## e2e runs, all at `7a1d7db`, all reported

| Run | Conditions | Result |
|---|---|---|
| 1 | default local workers (11), while two Docker image builds ran | 87 passed, 3 failed, 2 skipped. The failures: a focus timing in `acceptance-keyboard-live`, and the fake-microphone transcript in `journey-voice-live` and `voice.spec`. |
| 2 | default local workers (11), machine otherwise idle | 68 passed, 7 failed, 15 did not run, 2 skipped. Timeouts and visibility waits across 7 different live specs. |
| rerun | the 3 specs of run 1, idle | 20 passed |
| **final** | `--workers=1` (CI uses `workers: 1`) | **90 passed, 2 skipped** (200 % zoom: needs a real display; performance sample: opt-in) |

Decision on runs 1 and 2: the failures moved between specs from run to run, and each one passed alone and in the CI-like run. Eleven parallel live stacks (each with its own API process, database and migration) overload this laptop. This is recorded and not hidden. If the same specs fail in CI, reopen as a defect.

## What changed in this ticket

- `apps/api/src/app.ts`: D31-01 fix (malformed or unsupported bodies return 422, not 500).
- `apps/api/src/modules/domain/http.ts`, `apps/api/src/modules/commands/store.ts`: D31-02 fix (`ENSURE_PROFILE`).
- Tests: `tests/foundation/trace-ids.test.ts`, `tests/profile-db/ensure-profile.test.mjs`, `tests/e2e/release-performance-live.spec.ts` (opt-in).
- `scripts/perf/commit-latency.mjs` (database commit-cost probe); `scripts/run-e2e.mjs` forwards extra arguments to Playwright.
- No product rule, schema, migration, dependency, token, contract or threshold changed.
