import Fastify from 'fastify';
import { type DatabaseDependency, unavailableDatabase } from './database.js';

export function createApp(dependencies: { database?: DatabaseDependency } = {}) {
  const database = dependencies.database ?? unavailableDatabase;
  const app = Fastify({ logger: false });
  app.addHook('onClose', async () => database.close());
  app.setNotFoundHandler(async (request, reply) => reply.code(404).send({
    error: { code: 'NOT_FOUND', message: 'Resource not found.', requestId: request.id },
  }));
  app.setErrorHandler(async (error, request, reply) => {
    const validation = typeof error === 'object' && error !== null && 'validation' in error && Array.isArray(error.validation);
    return reply.code(validation ? 422 : 500).send({
      error: { code: validation ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR', message: validation ? 'Invalid request.' : 'Internal server error.', requestId: request.id },
    });
  });
  app.get('/health/live', {
    schema: { response: { 200: { type: 'object', required: ['status'], additionalProperties: false, properties: { status: { const: 'ok', type: 'string' } } } } },
  }, async () => ({ status: 'ok' }));

  app.get('/health/ready', {
    schema: { response: {
      200: { type: 'object', required: ['status'], additionalProperties: false, properties: { status: { const: 'ready', type: 'string' } } },
      503: { type: 'object', required: ['status', 'pending'], additionalProperties: false, properties: { status: { const: 'not_ready', type: 'string' }, pending: { type: 'array', items: { type: 'string' } } } },
    } },
  }, async (_request, reply) => {
    try {
      await database.ping();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'not_ready', pending: ['database'] });
    }
  });
  return app;
}
