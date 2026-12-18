/* global __ENV, __ITER */
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';

// All non-smoke profiles require an explicitly staged host. Failure injection is loopback-only.
const profile = __ENV.LOAD_PROFILE || 'smoke';
const profiles = {
  smoke: [{ duration: '30s', target: 2 }],
  sustained: [{ duration: '5m', target: 100 }, { duration: '5m', target: 5000 }, { duration: '60m', target: 5000 }],
  stress: [{ duration: '5m', target: 100 }, { duration: '2m', target: 10000 }, { duration: '5m', target: 10000 }],
  soak: [{ duration: '10m', target: 100 }, { duration: '5m', target: 5000 }, { duration: '4h', target: 5000 }],
  'local-smoke': [{ duration: '30s', target: 10 }],
  'quota-exhaustion': [{ duration: '30s', target: 1 }],
  'request-throttle': [{ duration: '15s', target: 2 }],
  'provider-protection': [{ duration: '15s', target: 2 }],
  'failure-recovery': [{ duration: '3m', target: 3 }],
};
if (!profiles[profile]) throw new Error(`Unknown LOAD_PROFILE: ${profile}`);
const baseUrl = __ENV.BASE_URL || 'http://127.0.0.1:3001';
const parsedBase = /^(https?):\/\/(\[[^\]]+\]|[^/:?#]+)(:\d+)?(?:[/?#]|$)/i.exec(baseUrl);
const protocol = parsedBase?.[1]?.toLowerCase();
const authority = parsedBase?.[2] || '';
const port = parsedBase?.[3] || '';
const baseOrigin = parsedBase ? `${protocol}://${authority}${port}` : '';
const hostname = authority.replace(/^\[|\]$/g, '').toLowerCase();

const counter = (name) => new Counter(name);
const workloadErrors = counter('workload_errors');
const quotaRefusals = counter('quota_exhausted_responses');
const throttleResponses = counter('request_throttle_responses');
const throttleAdmitted = counter('requests_admitted_before_throttle');
const protectionRefusals = counter('provider_protection_responses');
const protectionSuccesses = counter('provider_calls_before_protection');
const plannedFailures = counter('planned_api_failures');
const recoveries = counter('api_recoveries');
const normalLatency = new Trend('normal_tenant_latency', true);
const hotLatency = new Trend('hot_tenant_latency', true);

const arrivalScenario = (stages, exec, rateScale = 1) => ({
  executor: 'ramping-arrival-rate',
  exec,
  startRate: 1,
  timeUnit: '1s',
  preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || (profile === 'local-smoke' ? 5 : 1000)),
  maxVUs: Number(__ENV.MAX_VUS || (profile === 'local-smoke' ? 20 : 20000)),
  stages: stages.map((stage) => ({ ...stage, target: Math.max(1, Math.round(stage.target * rateScale)) })),
});

const scenarios = {};
if (profile === 'local-smoke') {
  scenarios.localSmoke = { executor: 'constant-arrival-rate', exec: 'healthWorkload', rate: 10, timeUnit: '1s', duration: '30s', preAllocatedVUs: 5, maxVUs: 20 };
} else if (profile === 'quota-exhaustion') {
  scenarios.quota = arrivalScenario(profiles[profile], 'quotaWorkload');
} else if (profile === 'request-throttle') {
  scenarios.throttle = arrivalScenario(profiles[profile], 'throttleWorkload');
} else if (profile === 'provider-protection') {
  scenarios.protection = arrivalScenario(profiles[profile], 'protectionWorkload');
} else if (profile === 'failure-recovery') {
  scenarios.failureRecovery = arrivalScenario(profiles[profile], 'failureRecoveryWorkload');
} else if (__ENV.HOT_AUTH_TOKEN) {
  // Independent executors guarantee a deliberate 80/20 normal/hot request split.
  scenarios.normal = arrivalScenario(profiles[profile], 'normalWorkload', 0.8);
  scenarios.hotTenant = arrivalScenario(profiles[profile], 'hotTenantWorkload', 0.2);
} else {
  scenarios.workload = arrivalScenario(profiles[profile], 'normalWorkload');
}

const thresholds = {
  http_req_duration: ['p(95)<800'],
  workload_errors: ['count==0'],
};
if (profile === 'failure-recovery') {
  thresholds.planned_api_failures = ['count>0'];
  thresholds.api_recoveries = ['count>0'];
} else {
  thresholds.http_req_failed = ['rate<0.01'];
}
if (profile === 'quota-exhaustion') thresholds.quota_exhausted_responses = ['count>0'];
if (profile === 'request-throttle') {
  thresholds.request_throttle_responses = ['count>0'];
  thresholds.requests_admitted_before_throttle = ['count>0'];
}
if (profile === 'provider-protection') {
  thresholds.provider_protection_responses = ['count>0'];
  thresholds.provider_calls_before_protection = ['count>0'];
}

export const options = { scenarios, thresholds };

function validateRunConfig() {
  if (!__ENV.BASE_URL || !parsedBase || authority.includes('@')) throw new Error('BASE_URL must be a valid absolute HTTP(S) URL without credentials');
  const host = hostname;
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
  const stagingHosts = (__ENV.STAGING_HOSTS || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  const markedStaging = /(^|[.-])(staging|stg)([.-]|$)/.test(host);
  if (profile === 'local-smoke' || profile === 'failure-recovery') {
    if (!loopback) throw new Error(`${profile} may only target loopback`);
  } else if (!markedStaging && !stagingHosts.includes(host)) {
    throw new Error('BASE_URL must be an explicitly staged host (name it staging/stg or list it in STAGING_HOSTS)');
  }
  if (!loopback && protocol !== 'https') throw new Error('Staging requests must use HTTPS');
  if (['smoke', 'sustained', 'stress', 'soak'].includes(profile) && !__ENV.AUTH_TOKEN) throw new Error('AUTH_TOKEN is required');
  if (profile === 'quota-exhaustion' && !__ENV.QUOTA_TEST_TOKEN) throw new Error('QUOTA_TEST_TOKEN for a Free test account is required');
  if (['request-throttle', 'provider-protection'].includes(profile) && (!__ENV.FUNDED_TEST_TOKEN || __ENV.PROVIDER_STUB_CONFIRMED !== 'true')) {
    throw new Error('FUNDED_TEST_TOKEN and PROVIDER_STUB_CONFIRMED=true for an isolated provider stub are required');
  }
}

export function setup() {
  validateRunConfig();
  const response = http.get(`${baseOrigin}/health/ready`, { timeout: '5s', responseCallback: http.expectedStatuses(200) });
  if (!check(response, { 'API and database readiness return 200': (r) => r.status === 200 })) {
    throw new Error(`API readiness failed with HTTP ${response.status}; refusing to start the workload`);
  }
}

function bodyCode(response) {
  try { return response.json('error.code'); } catch { return undefined; }
}

function healthRequest() {
  const response = http.get(`${baseOrigin}/health/ready`, { timeout: '5s', responseCallback: http.expectedStatuses(200) });
  return response;
}

export function healthWorkload() {
  const response = healthRequest();
  if (response.status !== 200) workloadErrors.add(1);
  check(response, { 'ready endpoint succeeds': (r) => r.status === 200 });
}

function readWorkload(token, tenantClass) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const routes = ['/api/v1/me', '/api/v1/tasks?limit=50', '/api/v1/lists', '/api/v1/availability'];
  // k6's iteration counter is VU-local; its route selection does not allocate tenants.
  const route = routes[(__ITER ?? 0) % routes.length];
  const response = http.get(`${baseOrigin}${route}`, { headers, tags: { route, tenant_class: tenantClass } });
  const ok = check(response, { 'read returns success': (r) => r.status >= 200 && r.status < 300 });
  if (!ok) workloadErrors.add(1);
  if (tenantClass === 'hot') hotLatency.add(response.timings.duration);
  else normalLatency.add(response.timings.duration);
}

export function normalWorkload() { readWorkload(__ENV.AUTH_TOKEN, 'normal'); }
export function hotTenantWorkload() { readWorkload(__ENV.HOT_AUTH_TOKEN, 'hot'); }

export function quotaWorkload() {
  const response = http.post(`${baseOrigin}/api/v1/commands/interpret`, JSON.stringify({ text: 'Add a load test task tomorrow' }), {
    headers: { Authorization: `Bearer ${__ENV.QUOTA_TEST_TOKEN}`, 'Content-Type': 'application/json' },
    responseCallback: http.expectedStatuses(429), tags: { case: 'free-owner-quota' },
  });
  if (response.status === 429 && bodyCode(response) === 'QUOTA_EXHAUSTED') quotaRefusals.add(1);
  else workloadErrors.add(1);
  check(response, { 'Free owner is refused with 429 QUOTA_EXHAUSTED': (r) => r.status === 429 && bodyCode(r) === 'QUOTA_EXHAUSTED' });
}

export function throttleWorkload() {
  const response = http.post(`${baseOrigin}/api/v1/commands/interpret`, JSON.stringify({ text: 'Add a request throttle test task tomorrow' }), {
    headers: { Authorization: `Bearer ${__ENV.FUNDED_TEST_TOKEN}`, 'Content-Type': 'application/json' },
    responseCallback: http.expectedStatuses(200, 429), tags: { case: 'per-owner-request-throttle' },
  });
  const code = bodyCode(response);
  if (response.status === 429 && code === 'RATE_LIMITED') throttleResponses.add(1);
  else if (response.status === 200) throttleAdmitted.add(1);
  else workloadErrors.add(1);
  check(response, { 'funded request is admitted or throttled with RATE_LIMITED': (r) =>
    (r.status === 200) || (r.status === 429 && code === 'RATE_LIMITED') });
}

export function protectionWorkload() {
  const response = http.post(`${baseOrigin}/api/v1/commands/interpret`, JSON.stringify({ text: 'Add a provider protection test task tomorrow' }), {
    headers: { Authorization: `Bearer ${__ENV.FUNDED_TEST_TOKEN}`, 'Content-Type': 'application/json' },
    responseCallback: http.expectedStatuses(200, 503), tags: { case: 'provider-protection' },
  });
  const code = bodyCode(response);
  if (response.status === 503 && code === 'PROVIDER_UNAVAILABLE') protectionRefusals.add(1);
  else if (response.status === 200) protectionSuccesses.add(1);
  else workloadErrors.add(1);
  check(response, { 'request is admitted or refused by provider protection': (r) =>
    (r.status === 200) || (r.status === 503 && code === 'PROVIDER_UNAVAILABLE') });
}

let outageObserved = false;
export function failureRecoveryWorkload() {
  const response = healthRequest();
  if (response.status === 0 || response.status >= 500) {
    plannedFailures.add(1);
    outageObserved = true;
  } else if (response.status === 200) {
    if (outageObserved) recoveries.add(1);
  } else {
    workloadErrors.add(1);
  }
}

export function handleSummary(data) {
  return { [__ENV.SUMMARY_OUT || 'dc049-summary.json']: JSON.stringify(data, null, 2) };
}
