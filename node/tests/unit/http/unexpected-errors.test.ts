import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1 } from '../../support/fixtures.ts';
import { repositoryFailingWith } from '../../support/failing-repository.ts';
import { AUTH_A, makeHttpHarness } from '../../support/http-harness.ts';

// What a driver error can look like: it names hosts, constraints and SQL. None of it may reach a client.
const SECRET_DETAIL = 'connect ECONNREFUSED 10.0.0.7:5432 relation "appointments" constraint appointments_pkey';

const REQUESTS = [
  { method: 'POST', url: '/appointments', payload: { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' } },
  { method: 'GET', url: '/appointments/99999999-9999-4999-8999-999999999999' },
  { method: 'GET', url: `/doctors/${DOCTOR_1}/appointments` },
  { method: 'POST', url: '/appointments/99999999-9999-4999-8999-999999999999/cancel' },
] as const;

describe('unexpected errors (ADR-0010)', () => {
  it.each(REQUESTS)('$method $url → 500 INTERNAL_ERROR with a generic message; details only in the log', async (request) => {
    const failure = new Error(SECRET_DETAIL);
    const { app, logger } = makeHttpHarness({ repository: repositoryFailingWith(failure) });

    const response = await app.inject({ ...request, headers: AUTH_A });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: { code: 'INTERNAL_ERROR', message: expect.any(String) as unknown },
    });
    expect(response.body).not.toContain('ECONNREFUSED');
    expect(response.body).not.toContain('appointments_pkey');
    expect(response.body).not.toContain('stack');
    expect(logger.entries).toEqual([
      {
        level: 'error',
        message: expect.any(String) as unknown,
        context: expect.objectContaining({ method: request.method, url: request.url, error: failure }) as unknown,
      },
    ]);
  });
});
