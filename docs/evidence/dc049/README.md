# DC-049 capacity certification

## Certificate status: NOT CERTIFIED

No approved staging deployment, representative seeded accounts, load generator, or DC-048 metering configuration was available in this checkout. Consequently, no sustained, stress, soak, hot-tenant, throttle, or provider-quota run is claimed. The 5,000 RPS for 60 minutes and 10,000 RPS stress targets remain **UNVERIFIED**. There is no 10M-user capacity claim or badge. The existing DC-031 sample was sequential, loopback-only, and used 100 tasks; it is not throughput evidence.

The executable k6 workload is [dc049-capacity.js](../../../scripts/perf/dc049-capacity.js). It measures the authenticated read mix and reports errors, latency, a separately tagged hot tenant, and optional provider-stub calls. `PROVIDER_STUB_URL` must be a local non-production stub. Stub responses are not live quota proof. Use separate staging credentials and the DC-048 quota/metering setup for throttle proof.

## Reproduction

Install k6 using the official distribution for the load-generator host. Build and deploy the exact candidate revision to an isolated, owner-approved staging environment, apply migrations, and prepare test-only accounts with at least 100 tasks, 5 availability windows, and representative list/schedule data per tenant. Keep production credentials and real provider calls out of this run.

```powershell
$env:BASE_URL = 'https://staging.example.invalid'
$env:AUTH_TOKEN = '<normal test-account token>'
$env:HOT_AUTH_TOKEN = '<dedicated hot-account token>'
$env:LOAD_PROFILE = 'sustained'
$env:SUMMARY_OUT = 'docs/evidence/dc049/sustained-summary.json'
k6 run scripts/perf/dc049-capacity.js
```

The built-in sustained profile ramps from 100 requests/second for 5 minutes to 5,000 requests/second for 60 minutes. The `stress` profile ramps to 10,000 requests/second and holds for 5 minutes; `soak` warms at 100 requests/second for 10 minutes then holds 5,000 requests/second for four hours. The k6 `ramping-arrival-rate` executor targets iteration starts; each iteration issues one API read. Record achieved `http_reqs` and generator CPU/network saturation. A run only counts toward target acceptance if the achieved rate meets the target with healthy generator headroom.

The script gates error rate below 1% and API p95 below the 800 ms operational SLO. Save the complete k6 JSON summary, k6 version, generator instance type/count, CPU/memory/network utilization, application revision, replica counts, database size/configuration, request mix, achieved RPS, and cloud cost with each run. Include a separate controlled throttle/failure exercise and verify recovery and alarms using the DC-047 runbook. Do not create a deliberate failure in shared or production infrastructure.

## Workload and data recipe

Use at least 100 distinct ordinary tenant accounts plus one isolated hot tenant; each starts with 100 open tasks, 5 weekday availability windows, lists, and schedule blocks. Add a second hot-tenant phase with 5,000 tasks after the owner and DC-046 database plan approve that fixture. Keep read-only load separate from write, provider, and failure tests. Export only synthetic IDs and aggregate metrics; never retain bearer tokens or task text in raw output. Record the seed script/revision and per-table counts in the run manifest.

## Results and limits

| Scenario | Required target | Result | Status |
| --- | --- | --- | --- |
| Sustained | 5,000 RPS for 60 minutes; p95 < 800 ms; errors < 1% | Not run; no target environment or calibrated generator | UNVERIFIED |
| Stress | 10,000 RPS; p95 < 800 ms; errors < 1% | Not run | UNVERIFIED |
| Soak | 4 hours at calibrated sustained mix | Not run | UNVERIFIED |
| Hot tenant and throttling | Demonstrate isolation and configured DC-048 limits | Not run; DC-048 is not integrated on this branch | UNVERIFIED |
| Provider quota | Live quota proof separated from provider stub | Not run; paid live calls not authorized | UNVERIFIED |

**Bottlenecks:** unknown at concurrent target load. DC-046 documents per-request query behavior and expressly does not measure throughput. **Infrastructure and cost:** unknown; staging capacity, generator fleet, and pricing inputs were unavailable. **Launch exposure:** do not make scale claims or expose a public launch based on capacity assumptions. Revisit after DC-048, a representative staging deployment, and target-rate runs with healthy generator headroom.
