/**
 * DC-047: structured logs and metrics without private content.
 *
 * One JSON line per event on stdout. Lines carrying metrics use CloudWatch's
 * Embedded Metric Format, so no metrics library or agent is needed.
 *
 * Redaction is by construction: callers pass identifiers, codes and numbers.
 * A string that does not look like one is replaced, never written. Error
 * messages are never logged, because they can quote task text or credentials.
 */
import { currentTraceId } from './trace.js';

export type Value = string | number | boolean | null | undefined;
export type Metric = Readonly<{ name: string; value: number; unit: 'Count' | 'Milliseconds' | 'Seconds' }>;
export type Sink = (line: string) => void;

export const NAMESPACE = 'PlanPal';
let sink: Sink | null = null;
let service = 'api';
let environment = 'local';

/** Silent until a process turns it on, so tests and scripts are not flooded. */
export function configureLogging(options: { service: string; sink?: Sink | null; environment?: string }) {
  service = options.service;
  sink = options.sink === undefined ? (line) => void process.stdout.write(line + '\n') : options.sink;
  environment = options.environment ?? process.env.PLANPAL_ENV ?? 'local';
}

// Spaces, quotes and "@" are not allowed, so free text and addresses cannot pass.
const SAFE = /^[A-Za-z0-9_.:/*-]{0,160}$/;
const CREDENTIAL = /eyJ[A-Za-z0-9_-]{8,}|\bsk-|sb_secret_|sb_publishable_/;
export function safe(value: Value): Value {
  if (typeof value !== 'string') return value;
  return SAFE.test(value) && !CREDENTIAL.test(value) ? value : '[redacted]';
}

export function logEvent(event: string, fields: Record<string, Value> = {}, metrics: readonly Metric[] = []) {
  if (!sink) return;
  const line: Record<string, unknown> = { time: new Date().toISOString(), event, service, Environment: environment };
  const traceId = currentTraceId();
  if (traceId) line.trace_id = traceId;
  for (const [key, value] of Object.entries(fields)) line[key] = safe(value);
  if (metrics.length) {
    for (const metric of metrics) line[metric.name] = metric.value;
    line._aws = { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: NAMESPACE, Dimensions: [['Environment']],
      Metrics: metrics.map(({ name, unit }) => ({ Name: name, Unit: unit })) }] };
  }
  sink(JSON.stringify(line));
}

/** Where it failed, without what it said: name, code and file:line positions only. */
export function describeError(error: unknown) {
  const e = error as { name?: unknown; code?: unknown; message?: unknown; stack?: unknown } | null | undefined;
  const stack = typeof e?.stack === 'string' ? e.stack : '';
  // The message can span lines, so drop everything up to its end before reading frames.
  const message = typeof e?.message === 'string' ? e.message : '';
  const at = message ? stack.indexOf(message) : -1;
  const body = at >= 0 ? stack.slice(at + message.length) : stack;
  const frames = body.split('\n').filter((l) => /^\s+at /.test(l))
    .map((l) => /([^\s()\\/]+(?:[\\/][^\s()\\/]+){0,2}):(\d+):\d+\)?\s*$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null).slice(0, 8)
    .map((m) => `${m[1]!.replaceAll('\\', '/')}:${m[2]}`);
  return {
    error_name: typeof e?.name === 'string' ? e.name : typeof error,
    error_code: typeof e?.code === 'string' ? e.code : null,
    error_at: frames.map((frame) => safe(frame)),
  };
}

export function logError(event: string, error: unknown, fields: Record<string, Value> = {}, metrics: readonly Metric[] = []) {
  if (!sink) return;
  const { error_at, ...rest } = describeError(error);
  logEvent(event, { ...fields, ...rest }, metrics);
  // Each frame was checked in describeError; a second line keeps them as a list.
  if (error_at.length) sink(JSON.stringify({ time: new Date().toISOString(), event: event + '_stack', service,
    trace_id: currentTraceId(), frames: error_at }));
}

/** An unexpected crash is reported (scrubbed) and the process exits so it is restarted. */
export function installCrashReporter() {
  const crash = (error: unknown) => {
    logError('crash', error, {}, [{ name: 'Crashes', value: 1, unit: 'Count' }]);
    process.exit(1);
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
}
