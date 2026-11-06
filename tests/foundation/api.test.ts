import { afterEach, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';

const apps: ReturnType<typeof createApp>[] = [];
function app() { const instance = createApp(); apps.push(instance); return instance; }
afterEach(async () => { await Promise.all(apps.splice(0).map(instance => instance.close())); });

it('reports process liveness without needing a paid provider or database', async () => {
  const response = await app().inject({ method: 'GET', url: '/health/live' });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: 'ok' });
});
it('does not report full dependency readiness before Erny integrates the database', async () => {
  const response = await app().inject({ method: 'GET', url: '/health/ready' });
  expect(response.statusCode).toBe(503);
  expect(response.json()).toEqual({ status: 'not_ready', pending: ['database_integration'] });
});
it('does not expose a fake task API and returns the shared not-found envelope', async () => {
  const response = await app().inject({ method: 'GET', url: '/api/v1/tasks' });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.', requestId: expect.any(String) } });
});
it('redacts internal failure details from API responses', async () => {
  const instance = app();
  instance.get('/failure-probe', async () => { throw new Error('synthetic-private-provider-detail'); });
  const response = await instance.inject({ method: 'GET', url: '/failure-probe' });
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain('synthetic-private-provider-detail');
  expect(response.json().error.code).toBe('INTERNAL_ERROR');
});
it('normalizes framework input validation to 422 without exposing supplied values', async () => {
  const instance = app();
  instance.get('/validation-probe', { schema: { querystring: { type: 'object', properties: { count: { type: 'integer', minimum: 1 } }, required: ['count'] } } }, async () => ({ ok: true }));
  const response = await instance.inject({ method: 'GET', url: '/validation-probe?count=synthetic-private-value' });
  expect(response.statusCode).toBe(422);
  expect(response.json().error.code).toBe('VALIDATION_ERROR');
  expect(response.body).not.toContain('synthetic-private-value');
});
