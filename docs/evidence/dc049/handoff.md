# DC-049 handoff — capacity certification

Owner C, reviewer B. Base checked out: `c-dc-047-followup`. DC-045/046/047 implementation evidence exists in this checkout. DC-048 is still marked To Do in `docs/handoff/manifest.json`, and staging is not available.

## Deliverables

- `scripts/perf/dc049-capacity.js`: opt-in k6 authenticated workload, smoke/sustained/stress/soak profiles, error and latency thresholds, hot-tenant tags, and optional isolated provider stub.
- `docs/evidence/dc049/README.md`: dataset recipe, run instructions, measurement requirements, certificate status, and target matrix.

## Outcome

**NOT CERTIFIED.** No load run was executed because this checkout has no k6 executable, staging endpoint, test credentials, or DC-048 integrated quota configuration. The required 5,000 RPS/60 minute and 10,000 RPS targets remain unverified. No raw load metrics are represented as collected. DC-031's sequential 100-task local sample is not throughput evidence. 10M-user claims remain prohibited.

The k6 profiles currently use VU ramps and are intended for workload characterization; they do not establish a fixed achieved RPS. The owner must calibrate generators and capture their resource saturation before target-rate acceptance. Real provider quota proof needs separately authorized provider access; the optional local stub is excluded from it.

## Verification and blockers

No tests or load commands were run in this environment. Before certification: complete DC-048; provision isolated staging and generator capacity; prepare synthetic fixtures; run sustained, stress, soak, hot-tenant, throttle, and failure/recovery scenarios; retain the raw k6 output and infra cost/health evidence; update the certificate with measured values and limits.
