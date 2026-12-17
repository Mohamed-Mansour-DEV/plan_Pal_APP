import { registerPlans } from './modules/domain/plans.js';
import { registerSchedule } from './modules/domain/schedule.js';
import { registerAvailability } from './modules/domain/availability.js';
import { registerTasks } from './modules/domain/tasks.js';
import { registerProfiles } from './modules/domain/profiles.js';
import { registerClassificationLifecycle } from './modules/domain/classification-lifecycle.js';
import { DomainError, invalid } from './modules/domain/http.js';
import { registerTranscription, type TranscriptionOptions } from './modules/transcription/route.js';
import { registerCommandExecution } from './modules/commands/apply.js';
import { registerCommands, type CommandOptions } from './modules/commands/route.js';
import { autoClassify, registerJobs, type ClassificationJobsOptions } from './modules/jobs/route.js';
import Fastify from 'fastify';
import { registerObservability } from './observability/http.js';
import { TRACE_HEADER, traceIdFrom } from './observability/trace.js';
import { registerIdentity } from './modules/identity/boundary.js';
import type { IdentityVerifier } from './modules/identity/auth.js';
import { type DatabaseDependency, unavailableDatabase } from './database.js';

export function createApp(dependencies: { database?: DatabaseDependency; identity?: IdentityVerifier; allowedOrigins?: readonly string[]; transcription?: TranscriptionOptions; commands?: CommandOptions; classification?: ClassificationJobsOptions } = {}) {
  const database = dependencies.database ?? unavailableDatabase;
  const app = Fastify({ logger: false, genReqId: (request) => traceIdFrom(request.headers[TRACE_HEADER]) });
  registerObservability(app); // first, so refused requests are traced too
  registerIdentity(app, dependencies.identity, dependencies.allowedOrigins ?? [], database);
  registerProfiles(app, database);
  registerAvailability(app, database);
  registerSchedule(app, database);
  registerPlans(app, database);
  const classify = autoClassify(dependencies.classification);
  registerTasks(app, database, classify);
  registerJobs(app, database, dependencies.classification);
  registerClassificationLifecycle(app, database);
  registerTranscription(app, dependencies.transcription);
  registerCommandExecution(app, database, classify);
  registerCommands(app, database, dependencies.commands);
  app.addHook('onClose', async () => database.close());
  app.setNotFoundHandler(async (request, reply) => reply.code(404).send({
    error: { code: 'NOT_FOUND', message: 'Resource not found.', requestId: request.id },
  }));
  app.setErrorHandler(async (error, request, reply) => {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    const domain = error instanceof DomainError ? error
      : code === 'FST_ERR_CTP_BODY_TOO_LARGE' ? new DomainError(422, 'VALIDATION_ERROR', 'The upload is too large.') // DC-020: bounded uploads
      : ['23514','22003','22007','22008'].includes(String(code)) ? invalid() : undefined;
    if (domain) return reply.code(domain.status).send({ error: { code: domain.code, message: domain.message, requestId: request.id } });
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
