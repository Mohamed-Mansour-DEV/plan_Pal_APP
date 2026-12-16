# DC-031 — Release reliability and performance verification

Owner B, reviewer A. Plan Pal Execution Blueprint, DC-031 and the Section 12 reliability and operations gate.

**Status: work done, release BLOCKED.** No critical defect was found in the tested scope. Two defects were found and fixed. The local performance thresholds pass. Gates that need staging, live providers or people (PO/CR, observed users) are still open. They are shown as blocking, not as passing.

Branch `arda-dc-031`, base `da326e6`: `m-dc-027` (DC-023 to DC-028), with `arda-dc-029` and `c-dc-030` merged, so DC-026, 027, 029 and 030 are all present. Tested code commit: `7a1d7db009a420be239cb4bbb5be8b07ae549d48`. [verification.json](verification.json) lists every command, log and count.

## Deliverables

- [release-quality-report.md](release-quality-report.md): Section 12 decision record, reliability gate item by item, re-run ownership and concurrency suites, request-ID check, local Compose setup/backup/restore rehearsal, and every e2e run.
- [performance-sample.md](performance-sample.md): 100 tasks, 30 samples per operation, 3 runs plus a pre-fix baseline. Stated conditions: dataset, machine, loopback API/DB, no network, warm process. Provider stand-in latency is reported separately and is not real model latency. Raw data is in [performance/](performance/).
- [defect-register.md](defect-register.md): every known defect classified as critical, blocks release, accepted (with owner) or fixed.

## Results against thresholds

| Threshold | Measured (local) | Status |
|---|---|---|
| Ordinary API p95 < 800 ms, ≥ 30 requests, 100 tasks | worst operation p95 27.2 ms; all 360 samples p95 18.8–20.9 ms (3 runs). Before the D31-02 fix: 697.5 ms. | PASS locally; staging NOT MEASURABLE (blocks) |
| Local UI interactions < 200 ms | worst p95 73.7 ms (wall time, upper bound); worst Event Timing 56 ms | PASS locally |
| External model latency reported separately | stand-in only: interpret p95 35.5–44 ms; real provider not measured | NOT MEASURABLE (no authorized provider) |
| Errors carry trace IDs | 15 error classes: body `requestId` = access-log `request_id`; also over HTTPS in Compose | PASS |
| Setup/backup tests | Compose build, up, migrate twice, smoke over HTTPS, restart persistence, backup, restore-verify (19 tables match), corrupted dump rejected | PASS locally; staging NOT MEASURABLE (blocks) |
| No critical defect | 0 open | PASS (tested scope) |

## Fixes (minimal, each with a test)

1. **D31-01**: malformed JSON, an empty JSON body or an unsupported content type returned 500 `INTERNAL_ERROR`. They now return 422 `VALIDATION_ERROR`, with the request ID (`apps/api/src/app.ts`). The new test fails without the fix: 3 failed, 13 passed.
2. **D31-02**: the per-request "create the profile if missing" insert fired the `profile_timezone` BEFORE INSERT trigger (`pg_timezone_names`) on every request. That cost about 230 ms per request on this machine. The insert now runs only when the row is missing; `ON CONFLICT` still handles the first-request race (`ENSURE_PROFILE` in `apps/api/src/modules/domain/http.ts`, also used in `commands/store.ts`). The test uses `EXPLAIN ANALYZE` trigger counts. Worst API p95 dropped from 697.5 to 27.2 ms. Task list load dropped from 12.5 s to 1.2 s.

No product rule, schema, migration, contract, dependency, token or threshold changed.

## For reviewer A

- Confirm or change the *proposed* decisions in the defect register: D31-03 (N+1 task list, owner A), D31-04 (per-process request IDs, owner B), D31-05 (one ECONNRESET, not reproduced), D31-06 (aborted duplicate requests).
- Check that D31-02 keeps the DC-002/DC-012 locking order: the `SELECT … FOR UPDATE` on the profile row is unchanged and still follows the insert.
- `scripts/run-e2e.mjs` now forwards extra arguments to Playwright. This is how the opt-in performance spec and `--workers=1` run locally. With no arguments nothing changes.

## Limits

- One Windows laptop, loopback only. Staging (TLS, proxy, network, real Supabase on every request) was not measured, because no staging server exists.
- No live model, transcription or Supabase call: none is authorized. Provider numbers are stand-in overhead only.
- The Compose rehearsal ran on Docker Desktop for Windows with placeholder Supabase values and a Caddy local certificate. It is not the DC-030 staging evidence (runbook §8 is still open).
- e2e with the default 11 local workers failed in both full runs (different specs each time, timeouts under load). The CI-like `--workers=1` run passed fully. All runs are recorded.
- Nothing was pushed or posted.
