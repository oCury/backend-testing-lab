import { describe, expect, it } from 'vitest';
import { DOCTOR_1, TENANT_A } from '../../support/fixtures.ts';
import { AUTH_A, makeHttpHarness } from '../../support/http-harness.ts';

const ONE_MIB = 1_048_576;

const VALID_JSON = JSON.stringify({
  doctor_id: DOCTOR_1,
  patient_id: '22222222-2222-4222-8222-222222222222',
  scheduled_at: '2030-01-15T14:00:00Z',
});

const MALFORMED_BODIES: readonly (readonly [string, Record<string, string>, string | undefined])[] = [
  ['invalid JSON', { 'content-type': 'application/json' }, '{"doctor_id": '],
  ['an empty body declared as JSON', { 'content-type': 'application/json' }, ''],
  ['no body and no Content-Type', {}, undefined],
  ['a JSON text sent as text/plain', { 'content-type': 'text/plain' }, VALID_JSON],
  ['a form-encoded body', { 'content-type': 'application/x-www-form-urlencoded' }, 'doctor_id=x'],
];

describe('POST /appointments: the body must be JSON (behavioral-contract §5, MALFORMED_REQUEST)', () => {
  it.each(MALFORMED_BODIES)('%s → 400 MALFORMED_REQUEST, nothing persisted', async (_case, headers, payload) => {
    const { app, repository } = makeHttpHarness();

    const response = await app.inject({ method: 'POST', url: '/appointments', headers: { ...AUTH_A, ...headers }, ...(payload === undefined ? {} : { payload }) });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: { code: 'MALFORMED_REQUEST', message: expect.any(String) as unknown },
    });
    expect(await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1)).toEqual([]);
  });

  it('a body over the 1 MiB limit → 400 MALFORMED_REQUEST (the catalogue has no 413)', async () => {
    const { app } = makeHttpHarness();
    const oversized = JSON.stringify({ padding: 'x'.repeat(ONE_MIB) });

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: { ...AUTH_A, 'content-type': 'application/json' },
      payload: oversized,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ success: false, data: null, error: { code: 'MALFORMED_REQUEST' } });
  });

  it('accepts a JSON media type with a charset parameter', async () => {
    const { app } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: { ...AUTH_A, 'content-type': 'application/json; charset=utf-8' },
      payload: VALID_JSON,
    });

    expect(response.statusCode).toBe(201);
  });

  it('checks authentication before parsing: invalid JSON without a token is 401, not 400', async () => {
    const { app } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  });
});
