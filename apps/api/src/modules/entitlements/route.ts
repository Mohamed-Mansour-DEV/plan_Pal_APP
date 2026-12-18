/**
 * DC-056 routes.
 *   GET  /api/v1/entitlements           what this account may use now, plus the binding token for purchases
 *   POST /api/v1/entitlements/verify    submit a purchase proof; the server verifies it with the store and binds it
 *   POST /api/v1/entitlements/restore   resubmit proofs after a reinstall or on a new device
 *   POST /webhooks/store/:platform      signed store notifications (server to server, outside /api/v1)
 *
 * None of these routes accepts a plan, tier or capability from the caller. The webhook is outside the sign-in
 * boundary on purpose: its only credential is the store's signature, checked by the StoreAdapter.
 */
import type { FastifyInstance } from 'fastify';
import { DomainError, invalid, validRequest, validResponse } from '../domain/http.js';
import { requireIdentity } from '../identity/boundary.js';
import { OwnerThrottle } from '../../security/limits.js';
import { PLATFORMS, type Platform } from './lifecycle.js';
import type { EntitlementService } from './service.js';

export const WEBHOOK_BODY_LIMIT = 65_536;
const VERIFY_LIMITS = { perMinute: 10, perDay: 200 };

export function registerEntitlements(app: FastifyInstance, service: EntitlementService, now: () => number = Date.now) {
  const throttle = new OwnerThrottle(VERIFY_LIMITS);
  const respond = (operation: string, body: unknown) => {
    if (!validResponse(operation, 200, body)) throw new Error('Invalid domain response.');
    return body;
  };
  const limited = (owner: string, reply: { header(name: string, value: string): unknown }) => {
    const taken = throttle.take(owner, now());
    if (taken.ok) return;
    void reply.header('Retry-After', String(taken.retryAfterSeconds));
    throw new DomainError(429, 'RATE_LIMITED', 'Too many purchase checks. Wait a moment and try again.');
  };

  app.get('/api/v1/entitlements', async (request, reply) => {
    const owner = requireIdentity(request).ownerId.toLowerCase();
    if (!validRequest('getEntitlements', { params: {}, query: request.query, body: undefined })) throw invalid();
    return reply.code(200).send(respond('getEntitlements', await service.read(owner)));
  });

  app.post('/api/v1/entitlements/verify', async (request, reply) => {
    const owner = requireIdentity(request).ownerId.toLowerCase();
    if (!validRequest('verifyPurchase', { params: {}, query: request.query, body: request.body })) throw invalid();
    limited(owner, reply);
    const proof = request.body as { platform: Platform; token: string };
    return reply.code(200).send(respond('verifyPurchase', await service.verifyPurchase(owner, proof.platform, proof.token)));
  });

  app.post('/api/v1/entitlements/restore', async (request, reply) => {
    const owner = requireIdentity(request).ownerId.toLowerCase();
    if (!validRequest('restorePurchases', { params: {}, query: request.query, body: request.body })) throw invalid();
    limited(owner, reply);
    const { proofs } = request.body as { proofs: Array<{ platform: Platform; token: string }> };
    return reply.code(200).send(respond('restorePurchases', await service.restore(owner, proofs)));
  });

  // The signature covers the exact bytes, so this scope keeps the body as a string instead of parsed JSON.
  void app.register(async (scope) => {
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(['application/json', 'text/plain'], { parseAs: 'string', bodyLimit: WEBHOOK_BODY_LIMIT }, (_request, body, done) => { done(null, body); });
    scope.post<{ Params: { platform: string } }>('/webhooks/store/:platform', async (request, reply) => {
      const platform = request.params.platform as Platform;
      if (!PLATFORMS.includes(platform)) throw new DomainError(404, 'NOT_FOUND', 'Resource not found.');
      const headers: Record<string, string | undefined> = {};
      for (const [name, value] of Object.entries(request.headers)) headers[name.toLowerCase()] = Array.isArray(value) ? value.join(',') : value;
      const outcome = await service.handleNotification(platform, typeof request.body === 'string' ? request.body : '', headers);
      return reply.code(200).send({ received: true, outcome });
    });
  });
}
