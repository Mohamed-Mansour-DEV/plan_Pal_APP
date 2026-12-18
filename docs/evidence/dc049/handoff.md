# DC-049 handoff — capacity certification

Owner C, reviewer B. Branch `c-dc-049` is based on current `main` and contains only DC-049 changes; the unrelated DC-047 follow-up commit was excluded. DC-045, DC-046, DC-047, and DC-048 are available on `main`.

## Deliverables

- `scripts/perf/dc049-capacity.js`: schema-inspected k6 workload with sustained/stress/soak profiles, explicit 80/20 hot-tenant executors, `429 QUOTA_EXHAUSTED` verification, DC-048 `503 PROVIDER_UNAVAILABLE` provider-protection exercise, safe loopback failure/recovery, strict readiness, and host guards.
- `.github/workflows/ci.yml`: isolated CI service with one API process and PostgreSQL for a bounded local-stack k6 sample; uploads raw summary and runner metadata.
- `docs/evidence/dc049/README.md`: reproducible workload/data recipe, per-scenario results, measured envelope, limitations, and operator instructions.
- `docs/evidence/dc049/performance/ci-local-smoke.json` and `ci-local-smoke-run-info.txt`: raw output and environment metadata from one bounded local-stack CI sample.

## Outcome

**NOT CERTIFIED, and DC-049 is PARTIAL.** The recorded 30-second local smoke run establishes only a small single-runner envelope for the PostgreSQL-backed readiness endpoint (301 iterations at 10.032/s, 0 failed requests, p95 1.182 ms). It does not prove the 5,000 RPS sustained target, 10,000 RPS stress target, four-hour soak, provider quota, production infrastructure, or 10M-user capacity. Those targets remain **UNVERIFIED** until representative isolated staging runs meet SLOs with healthy generator headroom.

DC-048 is integrated on `main`. The harness now distinguishes expected `429 QUOTA_EXHAUSTED` and `503 PROVIDER_UNAVAILABLE` refusals from workload errors and provides opt-in profiles for quota, provider protection, and recovery. Those credential-dependent scenarios (quota exhaustion, request throttle, provider protection, hot tenant, failure/recovery) are **not run** and are tracked as open work until isolated test accounts and a local provider stub are supplied. Costs derived from the DC-048 cost model use ASSUMED prices and are not real costs.

## Verification

CI runs `k6 inspect`, the bounded API/DB smoke scenario, and uploads the actual k6 JSON and runner metadata. Local syntax/lint checks do not substitute for the executor schema inspection or measured sample. All target scenarios and their limits are stated in the [README](README.md). No capacity certificate exists.
