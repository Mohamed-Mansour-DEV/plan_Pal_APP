import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireIdentity } from '../identity/boundary.js';
import { DomainError, invalid, validRequest, validResponse } from '../domain/http.js';
import { AccountErasure } from './erasure.js';

/** Fixed-window counter per key, bounded in memory. Per API instance: a shared limiter is owner infrastructure. */
export class FixedWindowLimiter {
  readonly #hits = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly limit: number, private readonly windowMs: number, private readonly maxKeys = 10_000, private readonly now = () => Date.now()) {}
  allow(key: string) {
    const now = this.now();
    let entry = this.#hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (this.#hits.size >= this.maxKeys) {
        for (const [name, value] of this.#hits) if (value.resetAt <= now) this.#hits.delete(name);
        // Still full: refuse rather than grow without bound.
        if (this.#hits.size >= this.maxKeys) return false;
      }
      entry = { count: 0, resetAt: now + this.windowMs };
      this.#hits.set(key, entry);
    }
    entry.count++;
    return entry.count <= this.limit;
  }
}

export type AccountRouteLimits = Readonly<{ request: FixedWindowLimiter; email: FixedWindowLimiter; verify: FixedWindowLimiter; receipt: FixedWindowLimiter }>;
export const defaultAccountLimits = (): AccountRouteLimits => ({
  request: new FixedWindowLimiter(5, 15 * 60_000),
  email: new FixedWindowLimiter(3, 60 * 60_000),
  verify: new FixedWindowLimiter(10, 15 * 60_000),
  receipt: new FixedWindowLimiter(30, 15 * 60_000),
});

const limited = () => new DomainError(429, 'RATE_LIMITED', 'Too many requests. Try again later.');
const bearer = (request: FastifyRequest) => {
  const header = request.headers.authorization;
  return header && /^Bearer [^\s,]+$/i.test(header) && header.length <= 16384 ? header.slice(7) : null;
};

function send(reply: FastifyReply, operation: string, status: number, payload: unknown) {
  if (!validResponse(operation, status, payload)) throw new Error('Invalid account response.');
  return reply.code(status).send(payload);
}

/** DC-040 routes. The three public routes are exempt from account JWTs in the DC-003 boundary. */
export function registerAccount(app: FastifyInstance, erasure: AccountErasure, limits: AccountRouteLimits = defaultAccountLimits()) {
  app.post('/api/v1/account/deletion', async (request, reply) => {
    const identity = requireIdentity(request);
    if (!validRequest('requestAccountDeletion', { params: request.params, query: request.query, body: request.body })) throw invalid();
    const body = request.body as { reauthentication_token: string; idempotency_key: string };
    const receipt = await erasure.requestInApp(identity, bearer(request) ?? '', body.reauthentication_token, body.idempotency_key);
    return send(reply, 'requestAccountDeletion', 202, receipt);
  });

  app.post('/api/v1/account/deletion-requests', async (request, reply) => {
    if (!validRequest('requestPublicDeletion', { params: request.params, query: request.query, body: request.body })) throw invalid();
    const email = (request.body as { email: string }).email.trim().toLowerCase();
    const digest = createHash('sha256').update(email).digest('hex');
    if (!limits.request.allow(request.ip) || !limits.email.allow(digest)) throw limited();
    await erasure.requestPublic(email);
    return send(reply, 'requestPublicDeletion', 202, { message: 'If the request is eligible, verification instructions will be sent.' });
  });

  app.post('/api/v1/account/deletion-requests/verify', async (request, reply) => {
    if (!limits.verify.allow(request.ip)) throw limited();
    if (!validRequest('verifyPublicDeletion', { params: request.params, query: request.query, body: request.body })) throw invalid();
    const body = request.body as { verification_token: string; idempotency_key: string };
    return send(reply, 'verifyPublicDeletion', 202, await erasure.verifyPublic(body.verification_token, body.idempotency_key));
  });

  app.get('/api/v1/account/deletion-requests/:receipt_id', async (request, reply) => {
    if (!limits.receipt.allow(request.ip)) throw limited();
    if (!validRequest('getDeletionReceipt', { params: request.params, query: request.query, body: request.body })) throw invalid();
    const token = bearer(request);
    if (!token) throw new DomainError(401, 'UNAUTHENTICATED', 'A receipt link is required.');
    const { receipt_id } = request.params as { receipt_id: string };
    return send(reply, 'getDeletionReceipt', 200, await erasure.readReceipt(receipt_id.toLowerCase(), token));
  });
}
