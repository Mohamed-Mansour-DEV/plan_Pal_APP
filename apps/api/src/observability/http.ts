/** DC-047: request tracing and one content-free log line per request. */
import type { FastifyInstance } from 'fastify';
import { logError, logEvent, type Metric } from './log.js';
import { runWithTrace, TRACE_HEADER } from './trace.js';

export function registerObservability(app: FastifyInstance) {
  app.addHook('onRequest', (request, reply, done) => {
    reply.header(TRACE_HEADER, request.id);
    runWithTrace(request.id, done);
  });
  app.addHook('onError', async (request, _reply, error) => {
    if ((error.statusCode ?? 500) >= 500) logError('request_error', error, { trace_id: request.id });
  });
  app.addHook('onResponse', async (request, reply) => {
    // The route pattern, never the URL: URLs carry IDs and query text.
    const route = request.routeOptions.url ?? 'unmatched';
    const health = route.startsWith('/health/');
    const metrics: Metric[] = health ? [] : [
      { name: 'Requests', value: 1, unit: 'Count' },
      { name: 'RequestLatency', value: Math.round(reply.elapsedTime), unit: 'Milliseconds' },
    ];
    if (reply.statusCode >= 500) metrics.push({ name: 'ServerErrors', value: 1, unit: 'Count' });
    if (health && reply.statusCode < 500) return;
    logEvent('request', { trace_id: request.id, method: request.method, route, status: reply.statusCode }, metrics);
  });
}
