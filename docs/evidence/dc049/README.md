# DC-049 capacity certification

## Certificate status: NOT CERTIFIED, and DC-049 is PARTIAL

**DC-049 is partial.** Only the `local-smoke` profile has run (readiness endpoint only, in CI). The DC-048 paths are scripted but **not run**: quota exhaustion (`429 QUOTA_EXHAUSTED`), request throttle, provider protection (`503 PROVIDER_UNAVAILABLE`), hot tenant, and failure/recovery. They are tracked as open work in the table under "Results and limits" and in the handoff and requirement matrix (row C6). The smoke reads `GET /health/ready` (a database ping) at about 0.2% of the 5,000/s target, so it says nothing about authenticated read capacity.

The reproducible harness now measures a bounded single-API/one-PostgreSQL local smoke workload and has opt-in profiles for sustained, stress, soak, quota exhaustion, provider protection, hot-tenant isolation, and local failure/recovery. A small smoke result is useful evidence about that runner only; it does not establish staging capacity. Until target-rate staging runs pass, the 5,000 RPS for 60 minutes and 10,000 RPS stress targets remain **UNVERIFIED**. There is no 10M-user claim or badge.

DC-048 is integrated on current `main` (PR #69). The API now enforces shared PostgreSQL usage quotas and provider protection: a funded owner over quota receives `429 QUOTA_EXHAUSTED`; provider protection or global capacity refusal returns `503 PROVIDER_UNAVAILABLE` with `Retry-After`. A Free owner is refused with `QUOTA_EXHAUSTED` before provider transmission. These behaviors can be exercised by the dedicated k6 profiles below. No real provider call is required for the quota profile; the provider-protection profile requires a local non-production provider stub.

The executable workload is [`scripts/perf/dc049-capacity.js`](../../../scripts/perf/dc049-capacity.js). Its correct `ramping-arrival-rate` configuration is checked by `k6 inspect` in CI. Normal and hot traffic use separate executors with an 80/20 rate split; this does not depend on a VU-local iteration counter. The script aborts if readiness fails, confines failure injection and the local smoke profile to loopback, and rejects every other host unless it is an exact entry in `STAGING_HOSTS`.

## Bounded local/API/DB smoke evidence

CI runs a 30-second, 10-iterations/second readiness workload against one built API process and a dedicated local PostgreSQL service on a single GitHub-hosted Ubuntu runner. The readiness endpoint pings the database. No identity token, provider key, provider call, or production system is involved. The runner checks the k6 script schema before execution and uploads the unaggregated k6 summary plus runner metadata as artifact `dc049-local-smoke-<commit>`.

The committed measurement record is [`performance/ci-local-smoke.json`](performance/ci-local-smoke.json), with environment details in [`performance/ci-local-smoke-run-info.txt`](performance/ci-local-smoke-run-info.txt). On commit `80f7fde`, k6 v0.57.0 ran on a 4-logical-CPU, 15 GiB GitHub-hosted Ubuntu runner for 30.004 seconds. One API process served the PostgreSQL 18.6 CI service. The workload issued 301 measured iterations (10.032/s); including the one setup readiness probe, k6 recorded 302 HTTP requests (10.065/s). All 302 readiness checks passed, there were zero failed requests, and p95 latency was **1.182 ms** (p95 threshold: 800 ms). This measures only `GET /health/ready` and its database ping; it uses no task fixture, user token, or provider call. It is a small single-host local-stack sample, not a target-scale certificate.

## Profiles and reproduction

The runner requires k6 0.57.0 or compatible. CI pins `grafana/k6:0.57.0` and runs:

```sh
k6 inspect scripts/perf/dc049-capacity.js
```

`local-smoke` is safe for loopback only and needs no token:

```sh
BASE_URL=http://127.0.0.1:3001 LOAD_PROFILE=local-smoke \
  SUMMARY_OUT=docs/evidence/dc049/performance/local-smoke.json \
  k6 run scripts/perf/dc049-capacity.js
```

Authenticated profiles require a dedicated isolated staging host (its exact host name must be listed in `STAGING_HOSTS`; a name that merely contains `staging` is not accepted) and test-only credentials. They do not accept an arbitrary or production URL. **Never list a production host in `STAGING_HOSTS`:** the script trusts that list, so a production entry would let it send load to production.

```sh
STAGING_HOSTS=api.staging.example.invalid BASE_URL=https://api.staging.example.invalid AUTH_TOKEN='<normal test account>' \
HOT_AUTH_TOKEN='<separate hot tenant>' LOAD_PROFILE=sustained \
SUMMARY_OUT=docs/evidence/dc049/performance/sustained.json \
  k6 run scripts/perf/dc049-capacity.js
```

The sustained profile warms at 100 requests/second for five minutes, ramps to 5,000/s over five minutes, then **holds 5,000/s for 60 minutes**. Stress warms at 100/s for five minutes, ramps to 10,000/s over two minutes, then holds for five minutes. Soak warms for ten minutes, ramps over five minutes, and holds 5,000/s for four hours. Each normal read iteration issues one authenticated API request. With a hot token, separate executors direct 80% of the requested arrival rate to normal tenants and 20% to the dedicated hot tenant. `http_reqs` and generator utilization must confirm the achieved rate; a rate target alone is not proof if the generator saturates.

The quota profile sends a bounded command request with a dedicated Free-account token. It passes only when the API responds `429 QUOTA_EXHAUSTED`; unexpected 429 codes, 2xx responses, and other statuses fail the profile. The provider is not called on this path. It requires isolated staging identity/command wiring but no paid test owner.

The request-throttle profile uses a funded test account and the local provider stub, with `COMMANDS_PER_MINUTE=1` on a dedicated API instance. It expects at least one admitted `200` followed by `429 RATE_LIMITED`; expected throttle responses are not counted as request failures. It is separate from the shared DC-048 quota profile.

The provider-protection profile requires a funded test account, a local non-production provider stub configured through the API's `OPENAI_BASE_URL`, and `PROVIDER_STUB_CONFIRMED=true`. On a fresh isolated quota database, configure `USAGE_SPIKE_CALLS_PER_WINDOW=1`; the run should record an admitted request followed by `503 PROVIDER_UNAVAILABLE` responses. Confirm the matching `provider_protection` record / `ProviderProtectionTrips` metric and that the stub receives no calls after the trip. This profile explicitly treats the designed 503 as an expected refusal, not a workload error. Never use live provider credentials for this exercise.

For the failure/recovery profile, start the API and k6 on the same local machine, run `LOAD_PROFILE=failure-recovery` for three minutes, stop only that local API process for about 20 seconds, then restart it. The profile requires both a connection/5xx failure and a subsequent successful readiness check on the same VU. It is loopback-only and has no service-wide load or failure threshold.

Regular throughput profiles require p95 below 800 ms and less than 1% failed requests. Expected quota/protection refusals are validated by their response code and excluded from the HTTP failure ratio; unexpected statuses fail the workload. Failure/recovery instead requires both observed outage and recovery.

## Dataset, raw metrics, infrastructure, and cost

For staging target runs, provision at least 100 synthetic ordinary tenant accounts with 100 open tasks, five availability windows, lists, and schedule blocks each. Use a separate hot tenant; add a 5,000-task hot-owner phase only after the DC-046 database plan approves it. Keep provider, write, and injected-failure phases separate from ordinary read throughput. Record the seed revision and per-table counts. Never put bearer tokens, task text, or audio in raw output.

Keep the full k6 JSON summary and `run-info.txt` for every run with the tested commit, k6 version, runner type/count, CPU/memory/network headroom, API replica count, database version/size/configuration, data counts, target/achieved RPS, workload mix, thresholds, and run cost. Costs must use actual provider and infrastructure prices (the prices in `docs/evidence/dc048/cost-model.md` are **ASSUMED**, not vendor prices, so any cost computed from them is an estimate, not a real cost); mock provider usage is not live quota evidence.

## Results and limits

| Scenario | Target or expected behavior | Evidence/result | Status |
| --- | --- | --- | --- |
| CI local smoke | Target 10 iterations/s for 30 seconds, one API, PostgreSQL-backed readiness | 301 iterations / 30.004 s (10.032/s); 302 HTTP requests including setup (10.065/s); 0/302 failed; p95 1.182 ms. [Raw summary](performance/ci-local-smoke.json), [runner metadata](performance/ci-local-smoke-run-info.txt) | Measured on CI runner only; not a staging certificate |
| Sustained | 5,000 RPS for 60 minutes; p95 < 800 ms; errors < 1% | Not run on staging | UNVERIFIED |
| Stress | 10,000 RPS held for 5 minutes; p95 < 800 ms; errors < 1% | Not run on staging | UNVERIFIED |
| Soak | 5,000 RPS held for 4 hours | Not run on staging | UNVERIFIED |
| Hot tenant | 20% separate scenario load; isolate against 80% normal traffic | Scripted, not run on staging | UNVERIFIED |
| Quota | Free owner gets `429 QUOTA_EXHAUSTED`; provider is not called | Scripted, needs test identity token | NOT RUN |
| Request throttle | Funded owner gets `429 RATE_LIMITED` after configured per-owner request limit; accepted 200 is observed first | Scripted, needs funded test token and local provider stub | NOT RUN |
| Provider protection | Configured call-spike limit admits then returns `503 PROVIDER_UNAVAILABLE`; protection trip and provider-call stop observed | Scripted, needs funded test account and local provider stub | NOT RUN |
| Failure/recovery | Local API interruption detected, then readiness restored | Scripted, loopback-only; not run | NOT RUN |

**Proven envelope:** limited to the measured request rate, latency, and error count in the CI local-smoke raw summary, on a single GitHub-hosted runner with one API process and the CI PostgreSQL service. It cannot be extrapolated to concurrent production users, cloud infrastructure, provider quotas, or tenant-data distributions.

**Bottlenecks, production infrastructure and target cost:** remain unknown at target concurrency. DC-046 measured query behavior but not throughput; DC-048 contributes shared quotas and provider protection, not a capacity result. Keep launch scale claims disabled until staging scenarios meet the stated SLO with healthy generator headroom and the failure/quota cases have raw evidence. No 10M-user support is claimed.
