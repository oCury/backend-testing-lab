import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { expectFailure } from '../support/assertions.ts';
import { booking, DOCTOR_1, testModeEnvironment, TOKEN_A } from '../support/fixtures.ts';
import { call } from '../support/http.ts';
import { hasMessage, listeningPort, type ServerProcess, spawnServer } from '../support/server-process.ts';
import { migrate } from '../support/global-setup.ts';

const UNEXPECTED_ERROR = 'unexpected error while handling a request';

// Contract §5 (500 INTERNAL_ERROR: "database down") and §3 (no driver details in error bodies), with
// a database of its own that the test stops under the running server.
describe('conformance: the database goes away while the server runs', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let server: ServerProcess | undefined;

  afterAll(async () => {
    server?.child.kill('SIGTERM');
    await server?.exited();
    await container?.stop().catch(() => undefined); // already stopped by the test
  });

  it('answers 500 INTERNAL_ERROR without leaking driver details, logs each failure with its url, and keeps serving', async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    server = spawnServer(inject('serverCommand'), testModeEnvironment(await migrate(container.getConnectionUri())));
    const baseUrl = `http://127.0.0.1:${String(listeningPort(await server.waitForLog(hasMessage('server listening'), '"server listening"')))}`;
    const api = (method: string, path: string, json?: unknown) => call(baseUrl, method, path, { token: TOKEN_A, ...(json === undefined ? {} : { json }) });
    expect((await api('POST', '/appointments', booking())).status).toBe(201);

    await container.stop();
    const listPath = `/doctors/${DOCTOR_1}/appointments`;
    const responses = [await api('POST', '/appointments', booking('2030-01-15T15:00:00Z')), await api('GET', listPath)];

    for (const response of responses) {
      expectFailure(response, 500, 'INTERNAL_ERROR');
      expect(response.text).not.toMatch(/ECONNREFUSED|5432|postgres|terminat|connect|dial|refused/i);
    }
    const running = server;
    await running.waitForLog((line) => line.msg === UNEXPECTED_ERROR && line.url === listPath, 'the unexpected error of the list request');
    const errors = running.logLines().filter((line) => line.msg === UNEXPECTED_ERROR);
    expect(errors.map((line) => [line.level, line.url])).toEqual([
      ['error', '/appointments'],
      ['error', listPath],
    ]);
    expect((await api('GET', '/appointments/not-a-uuid')).status).toBe(400); // still serving
  });
});
