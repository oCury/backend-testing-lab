import { describe, expect, inject, it } from 'vitest';
import { expectFailure } from '../support/assertions.ts';
import { booking, DOCTOR_1, FIXED_NOW, TENANT_A, testModeEnvironment, TOKEN_A } from '../support/fixtures.ts';
import { call } from '../support/http.ts';
import { hasMessage, listeningPort, spawnServer } from '../support/server-process.ts';

const UNREACHABLE_DATABASE_URL = 'postgres://nobody:nothing@127.0.0.1:1/never';
const PRODUCTION = { APP_ENV: 'production', PORT: '0', DATABASE_URL: UNREACHABLE_DATABASE_URL };

// Contract §1.1: the process contract, identical for both servers (environment, start-up refusal,
// fail-closed authentication outside test mode, graceful shutdown).
describe('conformance: the server process (contract §1.1)', () => {
  it.each([
    ['FIXED_NOW', { ...PRODUCTION, FIXED_NOW }],
    ['TEST_AUTH_TOKENS', { ...PRODUCTION, TEST_AUTH_TOKENS: JSON.stringify({ t: TENANT_A }) }],
    ['TEST_AUTH_TOKENS', { ...PRODUCTION, APP_ENV: 'TEST', TEST_AUTH_TOKENS: '' }],
    ['APP_ENV', { PORT: '0', DATABASE_URL: UNREACHABLE_DATABASE_URL }],
    ['PORT', { ...PRODUCTION, PORT: '65536' }],
    ['DATABASE_URL', { ...PRODUCTION, DATABASE_URL: 'mysql://user:s3cret@db/appointments' }],
  ])('refuses to start on an invalid %s: exit code 1, one stderr line naming it, never listening', async (variable, env) => {
    const server = spawnServer(inject('serverCommand'), env);

    const code = await server.exited();

    expect(code).toBe(1);
    expect(server.stderr().trim().split('\n')).toEqual([expect.stringContaining(variable) as unknown]);
    expect(server.stderr()).not.toContain('s3cret');
    expect(server.stdout()).not.toContain('server listening');
  });

  it('outside test mode no token is valid: every request is 401 (fail closed, ADR-0003)', async () => {
    const server = spawnServer(inject('serverCommand'), { ...PRODUCTION, DATABASE_URL: inject('databaseUrl') });
    try {
      const baseUrl = `http://127.0.0.1:${String(listeningPort(await server.waitForLog(hasMessage('server listening'), '"server listening"')))}`;

      const responses = [
        await call(baseUrl, 'POST', '/appointments', { token: TOKEN_A, json: booking() }),
        await call(baseUrl, 'GET', `/doctors/${DOCTOR_1}/appointments`, { token: TOKEN_A }),
      ];

      for (const response of responses) {
        expectFailure(response, 401, 'UNAUTHENTICATED');
      }
    } finally {
      server.child.kill('SIGTERM');
      await server.exited();
    }
  });

  it.each(['SIGTERM', 'SIGINT'] as const)('serves in test mode, then on %s stops gracefully: "server stopped", exit code 0', async (signal) => {
    const server = spawnServer(inject('serverCommand'), testModeEnvironment(inject('databaseUrl')));
    const listening = await server.waitForLog(hasMessage('server listening'), '"server listening"');
    const baseUrl = `http://127.0.0.1:${String(listeningPort(listening))}`;
    const served = await call(baseUrl, 'GET', `/doctors/${DOCTOR_1}/appointments`, { token: TOKEN_A });

    server.child.kill(signal);
    const code = await server.exited();

    expect(served.status).toBe(200);
    expect(listening).toMatchObject({ level: 'info', msg: 'server listening' });
    expect(code).toBe(0);
    expect(server.logLines().map((line) => line.msg)).toContain('server stopped');
  });
});
