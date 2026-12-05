import type { FastifyInstance } from 'fastify';
import { AppointmentService } from '../application/appointment-service.ts';
import type { Clock, Logger, NotificationService } from '../application/ports.ts';
import { FixedClock, SystemClock } from '../infrastructure/clocks.ts';
import { JsonLogger } from '../infrastructure/json-logger.ts';
import { type InfoLogger, LoggingNotifier } from '../infrastructure/logging-notifier.ts';
import { PostgresAppointmentRepository } from '../infrastructure/postgres-appointment-repository.ts';
import { createPostgresPool, reusingPoolQueries } from '../infrastructure/postgres-pool.ts';
import { buildApp } from './app.ts';
import { StaticTokenAuthAdapter } from './auth.ts';
import type { AppConfig } from './config.ts';

// Listen on every interface (containers, CI); clients in tests connect via 127.0.0.1.
const LISTEN_HOST = '0.0.0.0';

export interface ServerOverrides {
  readonly notifier?: NotificationService;
  readonly logger?: Logger & InfoLogger;
}

export interface RunningServer {
  readonly port: number;
  close(): Promise<void>;
}

// Composition root (docs/architecture.md §2): the one place that chooses concrete adapters.
// Outside test mode there is no token table, so every request is 401 (fail closed, ADR-0003).
export function composeServer(config: AppConfig, overrides: ServerOverrides = {}): FastifyInstance {
  const logger = overrides.logger ?? new JsonLogger(process.stdout);
  const pool = createPostgresPool(config.databaseUrl, logger);
  const clock: Clock = config.fixedNow ? new FixedClock(config.fixedNow) : new SystemClock();
  const service = new AppointmentService({
    repository: new PostgresAppointmentRepository(reusingPoolQueries(pool)),
    notifier: overrides.notifier ?? new LoggingNotifier(logger),
    clock,
    logger,
  });
  const auth = new StaticTokenAuthAdapter(config.testAuthTokens ?? new Map());
  const app = buildApp({ service, auth, logger });
  // Fastify closes the HTTP server first, then runs onClose: the pool outlives in-flight requests.
  app.addHook('onClose', async () => {
    await pool.end();
  });
  return app;
}

export async function startServer(config: AppConfig, overrides: ServerOverrides = {}): Promise<RunningServer> {
  const app = composeServer(config, overrides);
  await app.listen({ port: config.port, host: LISTEN_HOST });
  const address = app.server.address();
  if (address === null || typeof address === 'string') {
    await app.close();
    throw new Error('the server is not listening on a TCP port');
  }
  return { port: address.port, close: () => app.close() };
}
