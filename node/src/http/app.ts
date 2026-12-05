import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { AppointmentService } from '../application/appointment-service.ts';
import type { Logger } from '../application/ports.ts';
import { registerAppointmentRoutes } from './appointment-routes.ts';
import type { AuthAdapter } from './auth.ts';
import { failure } from './envelope.ts';
import { INTERNAL_ERROR, type MappedError, mapKnownError } from './error-mapping.ts';
import { registerBodyParser } from './request-body.ts';

// Larger bodies are rejected as MALFORMED_REQUEST (behavioral-contract §5).
export const BODY_LIMIT_BYTES = 1_048_576;

// Fastify answers 414 for longer path parameters; any id that fits in a request line must reach the
// UUID check and get VALIDATION_FAILED instead (Node's default header limit is 16 KiB).
const MAX_PARAM_LENGTH = 16_384;

export interface AppDependencies {
  readonly service: AppointmentService;
  readonly auth: AuthAdapter;
  readonly logger: Logger;
}

// The HTTP application without I/O wiring: tests build it with fakes, the composition root
// (server.ts) with PostgreSQL. Fastify's own logger is off; the Logger port receives the errors.
export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: BODY_LIMIT_BYTES, routerOptions: { maxParamLength: MAX_PARAM_LENGTH } });
  app.decorateRequest('tenantId', '');
  registerBodyParser(app);
  app.setErrorHandler((error: FastifyError, request, reply) => handleError(error, request, reply, deps.logger));
  // Encapsulated plugin: the authentication hook applies to these routes only.
  void app.register((routes) => {
    registerAppointmentRoutes(routes, deps);
    return Promise.resolve();
  });
  return app;
}

// One place maps every error (ADR-0010). Unknown errors are logged in full and answered generically.
function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply, logger: Logger): FastifyReply {
  const mapped = mapKnownError(error);
  if (mapped) {
    return send(reply, mapped);
  }
  logger.error('unexpected error while handling a request', { method: request.method, url: request.url, error });
  return send(reply, INTERNAL_ERROR);
}

function send(reply: FastifyReply, mapped: MappedError): FastifyReply {
  return reply.code(mapped.status).send(failure(mapped.code, mapped.message));
}
