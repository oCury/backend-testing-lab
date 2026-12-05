import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/http/config.ts';
import { type RunningServer, startServer } from '../../src/http/server.ts';
import { DOCTOR_1, PATIENT_1 } from '../support/fixtures.ts';
import { RecordingNotifier } from '../support/recording-notifier.ts';
import { startTestDatabase } from '../integration/support/postgres.ts';
import { E2eLogger } from './support/e2e-logger.ts';
import { call } from './support/http-client.ts';
import { testModeEnvironment, TOKEN_A } from './support/e2e-server.ts';

const LOG_DEADLINE_MS = 5_000;
const POLL_INTERVAL_MS = 20;
const SLOT = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' };

async function waitForLogEntry(logger: E2eLogger, message: string): Promise<void> {
  const deadline = Date.now() + LOG_DEADLINE_MS;
  while (!logger.entries.some((entry) => entry.message.includes(message))) {
    if (Date.now() > deadline) {
      throw new Error(`no log entry containing "${message}" within ${String(LOG_DEADLINE_MS)} ms`);
    }
    await delay(POLL_INTERVAL_MS);
  }
}

// ADR-0010 at the public boundary: the database disappears under a running server.
describe('E2E: the database goes away while the server runs', () => {
  let server: RunningServer | undefined;

  afterAll(async () => {
    await server?.close();
  });

  it('answers 500 INTERNAL_ERROR without leaking driver details, logs them, and keeps serving', async () => {
    const database = await startTestDatabase();
    const logger = new E2eLogger();
    server = await startServer(loadConfig(testModeEnvironment(database.connectionUri)), { notifier: new RecordingNotifier(), logger });
    const baseUrl = `http://127.0.0.1:${String(server.port)}`;
    const api = (method: string, path: string, json?: unknown) => call(baseUrl, method, path, { token: TOKEN_A, ...(json === undefined ? {} : { json }) });
    expect((await api('POST', '/appointments', SLOT)).status).toBe(201); // leaves an idle pooled connection

    await database.stop();
    await waitForLogEntry(logger, 'idle PostgreSQL client failed');
    const responses = [await api('POST', '/appointments', SLOT), await api('GET', `/doctors/${DOCTOR_1}/appointments`)];

    for (const response of responses) {
      expect(response.status).toBe(500);
      expect(response.json()).toEqual({ success: false, data: null, error: { code: 'INTERNAL_ERROR', message: expect.any(String) as unknown } });
      expect(response.text).not.toMatch(/ECONNREFUSED|5432|postgres|terminat|connect/i);
    }
    const requestErrors = logger.entries.filter((entry) => entry.message.startsWith('unexpected error while handling a request'));
    expect(requestErrors.map((entry) => entry.context.url)).toEqual(['/appointments', `/doctors/${DOCTOR_1}/appointments`]);
    expect((await api('GET', '/appointments/not-a-uuid')).status).toBe(400); // the process is still serving
  });
});
