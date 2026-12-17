# DC-031 performance sample

Section 12 target: local UI interactions under 200 ms, and ordinary API p95 under 800 ms across at least 30 sampled requests with 100 tasks. Report the dataset, warm/cold conditions and environment. Exclude external model latency and report it separately.

**Result on this local machine: both thresholds met. Measured on staging: not measurable, because no staging server exists (DC-030). The gate requires the staging measurement, so it stays blocking.**

## How it was measured

`tests/e2e/release-performance-live.spec.ts`, opt-in:

    DC031_PERF_SAMPLE=1 DC031_PERF_OUT=<file.json> E2E_WEB_PORT=5199 npm run test:e2e -- release-performance-live --workers=1

The spec writes the JSON first and then asserts the two thresholds, so a miss fails the spec. It is skipped in ordinary CI runs, because it measures whatever machine runs it.

| Condition | Value |
|---|---|
| Code | `7a1d7db009a420be239cb4bbb5be8b07ae549d48` (built `apps/api/dist`, `NODE_ENV=test`, access log on) |
| Dataset | One owner with 100 open tasks (30 min each) and 5 availability windows (09:00–17:00, Mon–Fri). The POST/DELETE samples add and then remove 34 extra tasks. |
| Database | Local PostgreSQL 18.6 on 127.0.0.1 (Windows), a fresh database with every migration. Commit cost: p95 0.5 ms read-only, 1.9 ms update ([commit-latency.json](performance/commit-latency.json), `scripts/perf/commit-latency.mjs`). |
| Identity | Local Supabase stand-in on 127.0.0.1. The API verifies the token against it on every request, so each sample includes that loopback round trip. **Real Supabase latency is not included.** |
| Model provider | Local OpenAI stand-in on 127.0.0.1 that answers at once. **Real model latency was not measured**, because paid provider calls are not authorized. |
| Network | None. Client, API, database, browser and stand-ins all run on one machine. |
| Warm/cold | The API process was already warm from setup requests. Each operation: the first call is reported as *first*, then 3 discarded warm-up calls, then 30 sequential measured calls. The client measures wall time with keep-alive `fetch`. No cold-process sample was taken. |
| Machine | Windows 11 (10.0.26300) x64, Intel Core Ultra 9 185H, 22 logical cores, 15 GB RAM, Node v24.21.0. Docker Desktop was idle (no containers). |
| Browser | Chrome 158.0.8127.108 (Playwright `chrome` channel), desktop viewport |
| Runs | Three runs at 13:25:50Z, 13:26:02Z and 13:26:15Z on 2026-12-16 ([run1](performance/run1.json), [run2](performance/run2.json), [run3](performance/run3.json)). Baseline with the D31-02 fix reverted at 13:28:53Z ([baseline](performance/baseline.json)). |

## Ordinary API (ms, client wall time; runs 1 / 2 / 3)

| Operation | first | p50 | p95 (30 samples) | max of 3 runs | p95 before D31-02 fix |
|---|---|---|---|---|---|
| GET /me | 4.9 / 4.8 / 4.9 | 4 / 3.4 / 3.6 | 6.7 / 5.4 / 5.3 | 8.2 | 255.5 |
| GET /tasks (first page, limit 50) | 18.5 / 15.7 / 17.1 | 4.7 / 5.1 / 5.7 | 6.5 / 7.3 / 7.2 | 7.8 | 7.6 |
| GET /tasks?q= (search) | 3.6 / 3.2 / 3.7 | 3.4 / 3.3 / 3.6 | 4.2 / 4.3 / 5.4 | 5.5 | 4.3 |
| GET /tasks/{id} | 35.2 / 30.1 / 30.9 | 5.7 / 6.2 / 5.8 | 7.2 / 9.4 / 8 | 14.8 | 400.3 |
| GET /lists | 9.3 / 9.3 / 7 | 2.9 / 2.6 / 3.1 | 4.8 / 6.1 / 5.2 | 8.2 | 437.9 |
| GET /availability (week) | 8.5 / 7.4 / 8.6 | 3.2 / 3.1 / 3.6 | 4 / 4.5 / 5.1 | 7.4 | 6.5 |
| GET /schedule (week) | 5.9 / 5.3 / 5.4 | 3.1 / 2.8 / 3 | 4.5 / 4.2 / 4.4 | 4.8 | 8.5 |
| PATCH /tasks/{id}/priority | 26.9 / 21.8 / 30.6 | 7.8 / 6.6 / 7.6 | 10.8 / 8.5 / 10.2 | 11.5 | 428.7 |
| PATCH /tasks/{id} | 10.8 / 8.4 / 10.1 | 6.7 / 6 / 7.3 | 9.3 / 8.3 / 9.2 | 10.2 | 382 |
| POST /tasks | 4.4 / 4.1 / 5.5 | 3.6 / 3 / 3.6 | 4.5 / 4.1 / 6 | 7.5 | 403.1 |
| DELETE /tasks/{id} | 6.6 / 5.1 / 5.6 | 3.8 / 3.9 / 4.1 | 4.9 / 5.1 / 5.2 | 6.8 | 407.3 |
| POST /plans (preview, 100 tasks) | 39.4 / 30.7 / 48.3 | 21.1 / 19.8 / 22.7 | 26.1 / 26.3 / 27.2 | 28.5 | 697.5 |
| **All 360 ordinary samples** | | 4.1 / 4 / 4.5 | **20.5 / 18.8 / 20.9** | 28.5 | 611.4 |

Worst operation p95: **27.2 ms** against the 800 ms threshold. Before the D31-02 fix it was 697.5 ms: it passed, but with little margin. The server-side handling time in the API access log agrees (run 2: `GET /api/v1/tasks` p95 6 ms, `PATCH /api/v1/tasks/:id` 8 ms, `POST /api/v1/plans` 27 ms).

## Provider-backed, reported separately (not in the gate)

`POST /commands/interpret` against the OpenAI stand-in, 5 calls per run (the per-owner limit is 10 a minute): p50 6.3 / 8.8 / 6.8 ms, p95 44 / 35.5 / 37.5 ms. This shows only the API work around a provider call. **It says nothing about real model or transcription latency.** That must be measured on staging with the real provider: Section 12 sets a 20 s server timeout, which the DC-029 suites test with stand-ins. Transcription was not sampled (per-owner limit 6 a minute, and voice is not retried).

## Local UI interactions (task list with 100 tasks; ms; runs 1 / 2 / 3)

Wall time measured by the test from the action to the visible result. It includes the Playwright command round trips, so it is an upper bound. The browser's own Event Timing (input to next paint, recorded at 16 ms and above) is shown too.

| Interaction | n | p50 | p95 | p95 before fix |
|---|---|---|---|---|
| Open the New task drawer | 10 | 48.6 / 45.1 / 47.3 | 73.7 / 59.7 / 58.9 | 70.1 |
| Close the drawer (Escape) | 10 | 17.9 / 17.9 / 18.8 | 21.5 / 21.8 / 21.1 | 26.6 |
| Type one character in Title | 10 | 34.6 / 32.1 / 34.7 | 40.9 / 38.1 / 43.3 | 46.6 |
| Load more (25 rows, no request: 0 API calls) | 3 | 60.9 / 54.6 / 62.5 | 63.2 / 57.1 / 68.2 | 64.5 |

Worst interaction p95: **73.7 ms**. Worst Event Timing entry: **56 ms** (115–139 entries per run). Both are under 200 ms.

**Not a local interaction, but recorded:** the task list was ready in 1219 / 1167 / 1207 ms with 106 API requests (100 × `GET /tasks/{id}`). With the D31-02 fix reverted it took 12 479 ms. See defect D31-03.

## Limits of this sample

- One machine, one run session, loopback only. Staging adds TLS, a reverse proxy, network latency and the real Supabase check on every request. Repeat the sample there before release (I-06).
- Sequential requests only. No concurrent-load test was run. The concurrency suites test correctness under races, not throughput.
- The UI was measured at a desktop viewport in Chrome only. No mobile device.
