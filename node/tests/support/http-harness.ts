import type { FastifyInstance } from 'fastify';
import { AppointmentService } from '../../src/application/appointment-service.ts';
import type { AppointmentRepository } from '../../src/application/ports.ts';
import { buildApp } from '../../src/http/app.ts';
import { StaticTokenAuthAdapter } from '../../src/http/auth.ts';
import { FixedClock } from './fixed-clock.ts';
import { TENANT_A, TENANT_B } from './fixtures.ts';
import { InMemoryAppointmentRepository } from './in-memory-appointment-repository.ts';
import { RecordingLogger } from './recording-logger.ts';
import { RecordingNotifier } from './recording-notifier.ts';

// HTTP component harness (docs/testing-strategy.md §1): real routing, validation, auth adapter and
// error mapping; the repository is the in-memory fake, the notifier a mock, the clock fixed.
export const TOKEN_A = 'token-tenant-a';
export const TOKEN_B = 'token-tenant-b';
export const NOW = new Date('2030-01-15T13:00:00.000Z');

export const AUTH_A = { authorization: `Bearer ${TOKEN_A}` } as const;
export const AUTH_B = { authorization: `Bearer ${TOKEN_B}` } as const;

export interface HttpHarness {
  readonly app: FastifyInstance;
  readonly repository: AppointmentRepository;
  readonly notifier: RecordingNotifier;
  readonly logger: RecordingLogger;
}

export interface HarnessOptions {
  readonly repository?: AppointmentRepository;
  readonly notifier?: RecordingNotifier;
  readonly now?: Date;
}

export function makeHttpHarness(options: HarnessOptions = {}): HttpHarness {
  const repository = options.repository ?? new InMemoryAppointmentRepository();
  const notifier = options.notifier ?? new RecordingNotifier();
  const logger = new RecordingLogger();
  const clock = new FixedClock(options.now ?? NOW);
  const service = new AppointmentService({ repository, notifier, clock, logger });
  const auth = new StaticTokenAuthAdapter(
    new Map([
      [TOKEN_A, TENANT_A],
      [TOKEN_B, TENANT_B],
    ]),
  );
  return { app: buildApp({ service, auth, logger }), repository, notifier, logger };
}
