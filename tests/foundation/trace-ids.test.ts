/**
 * DC-031: every error response carries a request ID that the client can quote
 * and that matches the access-log line for the same request. One request per
 * error class the API produces. Fake identity, stand-in databases, no network.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import type { DatabaseDependency } from '../../apps/api/src/database.js';
import type { IdentityVerifier } from '../../apps/api/src/modules/identity/auth.js';
import { DomainError } from '../../apps/api/src/modules/domain/http.js';
import type { AccessLogEntry } from '../../apps/api/src/security/access-log.js';
import { LIMITS } from '../../apps/api/src/security/limits.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const TASK = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'http://127.0.0.1:5173';
const identity: IdentityVerifier = { async verify(token) {
  if (token === 'good') return { ownerId: OWNER, sessionId: 's-good' };
  throw new Error('bad token');
} };
type App = ReturnType<typeof createApp>;
const apps: App[] = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

/** A database whose transactions fail the way the named case needs; ownership is false for every id. */
function database(failure: 'stale' | 'crash'): DatabaseDependency {
  return {
    async ping() {}, async close() {},
    async ownsResource() { return false; },
    async transaction() {
      if (failure === 'stale') throw new DomainError(409, 'VERSION_CONFLICT', 'Resource version has changed.');
      throw new TypeError('simulated driver fault');
    },
  };
}
function build(dependencies: Parameters<typeof createApp>[0], log: AccessLogEntry[]) {
  const app = createApp({ identity, allowedOrigins: [ORIGIN], accessLog: (entry) => log.push(entry), ...dependencies });
  apps.push(app);
  return app;
}
const auth = { authorization: 'Bearer good' };
const nested = (depth: number): unknown => (depth === 0 ? 'x' : { a: nested(depth - 1) });

type Case = { name: string; status: number; code: string; db?: 'stale' | 'crash' | 'none';
  request: { method: 'GET' | 'POST' | 'PATCH'; url: string; headers?: Record<string, string>; payload?: string } };
const cases: Case[] = [
  { name: 'missing token', status: 401, code: 'UNAUTHENTICATED', request: { method: 'GET', url: '/api/v1/tasks' } },
  { name: 'rejected token', status: 401, code: 'UNAUTHENTICATED', request: { method: 'GET', url: '/api/v1/tasks', headers: { authorization: 'Bearer forged' } } },
  { name: 'foreign origin', status: 403, code: 'UNAUTHENTICATED', request: { method: 'GET', url: '/api/v1/tasks', headers: { ...auth, origin: 'https://evil.example' } } },
  { name: 'unknown route', status: 404, code: 'NOT_FOUND', request: { method: 'GET', url: '/api/v1/no-such-route', headers: auth } },
  { name: 'foreign or missing resource', status: 404, code: 'NOT_FOUND', db: 'stale', request: { method: 'GET', url: `/api/v1/tasks/${TASK}`, headers: auth } },
  { name: 'contract validation', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: '{"title":""}' } },
  { name: 'ownership field in body', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: JSON.stringify({ title: 'x', owner_id: OWNER }) } },
  { name: 'too deep body', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: JSON.stringify(nested(40)) } },
  { name: 'body over the cap', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: JSON.stringify({ title: 'x'.repeat(LIMITS.jsonBodyBytes) }) } },
  // DC-031 regression: these three were 500 INTERNAL_ERROR before the fix.
  { name: 'malformed JSON', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: '{"title":' } },
  { name: 'empty JSON body', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: '' } },
  { name: 'unsupported content type', status: 422, code: 'VALIDATION_ERROR', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/xml' }, payload: '<task/>' } },
  { name: 'stale version', status: 409, code: 'VERSION_CONFLICT', db: 'stale', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: '{"title":"Pay rent"}' } },
  { name: 'data service missing', status: 503, code: 'PROVIDER_UNAVAILABLE', db: 'none', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: '{"title":"Pay rent"}' } },
  { name: 'unexpected fault', status: 500, code: 'INTERNAL_ERROR', db: 'crash', request: { method: 'POST', url: '/api/v1/tasks', headers: { ...auth, 'content-type': 'application/json' }, payload: '{"title":"Pay rent"}' } },
];

describe('DC-031 request IDs on errors', () => {
  it.each(cases)('$name: $status $code carries a request ID that matches the access log', async ({ status, code, db, request }) => {
    const log: AccessLogEntry[] = [];
    const app = build(db === 'none' || db === undefined ? {} : { database: database(db) }, log);
    const response = await app.inject(request);
    expect(response.statusCode).toBe(status);
    const body = response.json() as { error: { code: string; message: string; requestId: unknown } };
    expect(body.error.code).toBe(code);
    expect(typeof body.error.requestId).toBe('string');
    expect(String(body.error.requestId).length).toBeGreaterThan(0);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ request_id: body.error.requestId, status });
  });

  it('gives each request its own ID within one process', async () => {
    const log: AccessLogEntry[] = [];
    const app = build({}, log);
    const ids = new Set<string>();
    for (let index = 0; index < 20; index++) ids.add((await app.inject({ method: 'GET', url: '/api/v1/tasks' })).json().error.requestId);
    expect(ids.size).toBe(20);
    expect(new Set(log.map((entry) => entry.request_id))).toEqual(ids);
  });
});
