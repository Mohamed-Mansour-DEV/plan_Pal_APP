/* global __ENV, __ITER */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

// Load is opt-in and must target an owner-approved, isolated deployment.
// Required: BASE_URL, AUTH_TOKEN, LOAD_PROFILE=smoke|sustained|stress|soak.
// Optional: HOT_AUTH_TOKEN (second credential for the deliberately hot tenant).
const profile = __ENV.LOAD_PROFILE || 'smoke';
const profiles = {
  smoke: [{ duration: '30s', target: 2 }],
  sustained: [{ duration: '5m', target: 100 }, { duration: '60m', target: 5000 }],
  stress: [{ duration: '5m', target: 100 }, { duration: '2m', target: 10000 }, { duration: '5m', target: 10000 }],
  soak: [{ duration: '10m', target: 100 }, { duration: '4h', target: 5000 }],
};
if (!profiles[profile]) throw new Error(`Unknown LOAD_PROFILE: ${profile}`);
if (!__ENV.BASE_URL || !__ENV.AUTH_TOKEN) throw new Error('BASE_URL and AUTH_TOKEN are required');

export const options = {
  scenarios: {
    workload: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 1000),
      maxVUs: Number(__ENV.MAX_VUS || 20000),
      stages: profiles[profile],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800'],
    workload_errors: ['rate<0.01'],
  },
};

const failures = new Counter('workload_errors');
const hotTenantLatency = new Trend('hot_tenant_latency', true);
const throttleResponses = new Counter('throttle_responses');
const providerCalls = new Counter('provider_stub_calls');
const base = __ENV.BASE_URL.replace(/\/$/, '');

export function setup() {
  const r = http.get(`${base}/health/ready`);
  check(r, { 'readiness returns 200': (x) => x.status === 200 });
}

export default function () {
  const token = __ENV.HOT_AUTH_TOKEN && __ITER % 5 === 0 ? __ENV.HOT_AUTH_TOKEN : __ENV.AUTH_TOKEN;
  const isHot = token === __ENV.HOT_AUTH_TOKEN && Boolean(__ENV.HOT_AUTH_TOKEN);
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const routes = ['/api/v1/me', '/api/v1/tasks?limit=50', '/api/v1/lists', '/api/v1/availability'];
  const route = routes[__ITER % routes.length];
  const response = http.get(`${base}${route}`, { headers, tags: { route, tenant_class: isHot ? 'hot' : 'normal' } });
  const ok = check(response, { 'read returns success': (r) => r.status >= 200 && r.status < 300 });
  if (!ok) failures.add(1);
  if (response.status === 429) throttleResponses.add(1);
  if (isHot) hotTenantLatency.add(response.timings.duration);

  // Set PROVIDER_STUB_URL to a local, non-production stub only. It is deliberately
  // not a Plan Pal provider endpoint and never demonstrates real provider quota.
  if (__ENV.PROVIDER_STUB_URL && __ITER % 20 === 0) {
    const provider = http.get(__ENV.PROVIDER_STUB_URL, { tags: { route: 'provider_stub' } });
    if (provider.status >= 200 && provider.status < 300) providerCalls.add(1);
  }
  sleep(0.1);
}

export function handleSummary(data) {
  return { [__ENV.SUMMARY_OUT || 'dc049-summary.json']: JSON.stringify(data, null, 2) };
}
