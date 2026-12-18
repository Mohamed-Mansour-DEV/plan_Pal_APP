/**
 * DC-047 synthetic journey: is the service reachable, is its database reachable,
 * and is the sign-in boundary still closed? Uses no account and no user data.
 *
 *   SYNTHETIC_BASE_URL=https://example npm run ops:synthetic
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { configureLogging, logEvent } from '../observability/log.js';
import { runWithTrace } from '../observability/trace.js';

const STEPS = [
  { name: 'live', path: '/health/live', status: 200 },
  { name: 'ready', path: '/health/ready', status: 200 },
  { name: 'signed_out_is_refused', path: '/api/v1/me', status: 401 },
] as const;

export async function runSynthetic(baseUrl: string, fetchImpl: typeof fetch = fetch) {
  const traceId = randomUUID();
  return runWithTrace(traceId, async () => {
    let failed = 0;
    for (const step of STEPS) {
      let status: number | null = null;
      try {
        status = (await fetchImpl(new URL(step.path, baseUrl), {
          headers: { 'x-request-id': traceId }, signal: AbortSignal.timeout(5000), redirect: 'error' })).status;
      } catch { /* unreachable: status stays null */ }
      if (status !== step.status) failed++;
      logEvent('synthetic_step', { step: step.name, status, ok: status === step.status });
    }
    logEvent('synthetic', { ok: failed === 0 }, [
      { name: 'SyntheticRun', value: 1, unit: 'Count' },
      { name: 'SyntheticFailure', value: failed ? 1 : 0, unit: 'Count' },
    ]);
    return failed === 0;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  configureLogging({ service: 'synthetic' });
  const base = process.env.SYNTHETIC_BASE_URL;
  if (!base) { process.stderr.write('SYNTHETIC_BASE_URL is required.\n'); process.exitCode = 2; }
  else void runSynthetic(base).then((ok) => { process.exitCode = ok ? 0 : 1; });
}
