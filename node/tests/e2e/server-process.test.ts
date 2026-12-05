import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, TENANT_A } from '../support/fixtures.ts';
import { startTestDatabase, type TestDatabase } from '../integration/support/postgres.ts';
import { call } from './support/http-client.ts';
import { FIXED_NOW, testModeEnvironment, TOKEN_A } from './support/e2e-server.ts';
import { jsonLines, spawnServer } from './support/server-process.ts';

const UNREACHABLE_DATABASE_URL = 'postgres://nobody:nothing@127.0.0.1:1/never';
const PRODUCTION = { APP_ENV: 'production', PORT: '0', DATABASE_URL: UNREACHABLE_DATABASE_URL };

// The real entry point (npm start), as a separate OS process.
describe('E2E: the server process', () => {
  it.each([
    ['FIXED_NOW', { ...PRODUCTION, FIXED_NOW }],
    ['TEST_AUTH_TOKENS', { ...PRODUCTION, TEST_AUTH_TOKENS: JSON.stringify({ t: TENANT_A }) }],
  ])('refuses to start when %s is set outside APP_ENV=test: exit code 1, the variable named on stderr', async (variable, env) => {
    const server = spawnServer(env);

    const code = await server.exited();

    expect(code).toBe(1);
    expect(server.stderr()).toContain(variable);
    expect(server.stdout()).not.toContain('server listening');
  });

  describe('in test mode, against PostgreSQL', () => {
    let database: TestDatabase | undefined;

    beforeAll(async () => {
      database = await startTestDatabase();
    });

    afterAll(async () => {
      await database?.stop();
    });

    it('starts on an ephemeral port, serves a booking, logs the email stand-in, and exits 0 on SIGTERM', async () => {
      const server = spawnServer(testModeEnvironment(database?.connectionUri ?? ''));
      const listening = await server.waitForLog('server listening');
      const baseUrl = `http://127.0.0.1:${String(listening.port)}`;

      const created = await call(baseUrl, 'POST', '/appointments', {
        token: TOKEN_A,
        json: { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' },
      });
      const confirmation = await server.waitForLog('confirmation requested (email stand-in: logged, not sent)');
      server.child.kill('SIGTERM');
      const code = await server.exited();

      expect(created.status).toBe(201);
      expect(confirmation).toMatchObject({ level: 'info', appointmentId: created.json<{ data: { id: string } }>().data.id });
      expect(code).toBe(0);
      expect(jsonLines(server.stdout()).map((line) => line.msg)).toContain('server stopped');
    });
  });
});
