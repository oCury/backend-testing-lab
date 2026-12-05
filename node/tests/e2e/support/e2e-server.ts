import { afterAll, beforeAll, beforeEach } from 'vitest';
import { loadConfig } from '../../../src/http/config.ts';
import { type RunningServer, startServer } from '../../../src/http/server.ts';
import { TENANT_A, TENANT_B } from '../../support/fixtures.ts';
import { RecordingNotifier } from '../../support/recording-notifier.ts';
import { startTestDatabase, type TestDatabase } from '../../integration/support/postgres.ts';
import { E2eLogger } from './e2e-logger.ts';

// E2E boundary (docs/testing-strategy.md §7): the real composition root listening on an ephemeral
// port, the real PostgreSQL adapter, the real migrations, PostgreSQL 16 in a container. Substituted:
// email (recording notifier), time (FIXED_NOW, test mode), identity (TEST_AUTH_TOKENS, test mode).
export const TOKEN_A = 'e2e-token-tenant-a';
export const TOKEN_B = 'e2e-token-tenant-b';
export const FIXED_NOW = '2030-01-15T13:00:00Z';

export interface E2eContext {
  readonly baseUrl: string;
  readonly database: TestDatabase;
  readonly notifier: RecordingNotifier;
  readonly logger: E2eLogger;
}

export function testModeEnvironment(databaseUrl: string): Record<string, string> {
  return {
    APP_ENV: 'test',
    PORT: '0',
    DATABASE_URL: databaseUrl,
    FIXED_NOW,
    TEST_AUTH_TOKENS: JSON.stringify({ [TOKEN_A]: TENANT_A, [TOKEN_B]: TENANT_B }),
  };
}

// Registers the per-file lifecycle: container + migrations → server; TRUNCATE before each test;
// server closed (which closes its pool) before the container stops.
export function useE2eServer(): () => E2eContext {
  let context: E2eContext | undefined;
  let server: RunningServer | undefined;
  beforeAll(async () => {
    const database = await startTestDatabase();
    const notifier = new RecordingNotifier();
    const logger = new E2eLogger();
    try {
      server = await startServer(loadConfig(testModeEnvironment(database.connectionUri)), { notifier, logger });
    } catch (error) {
      await database.stop();
      throw error;
    }
    context = { baseUrl: `http://127.0.0.1:${String(server.port)}`, database, notifier, logger };
  });
  beforeEach(async () => {
    await current().database.truncate();
  });
  afterAll(async () => {
    try {
      await server?.close();
    } finally {
      await context?.database.stop();
    }
  });
  function current(): E2eContext {
    if (!context) {
      throw new Error('E2E server not started: beforeAll failed (is Docker running?)');
    }
    return context;
  }
  return current;
}
