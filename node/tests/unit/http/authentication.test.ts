import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, TENANT_A } from '../../support/fixtures.ts';
import { makeHttpHarness, TOKEN_A } from '../../support/http-harness.ts';

const VALID_BODY = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' };

const UNRESOLVABLE_IDENTITIES: readonly (readonly [string, Record<string, string>])[] = [
  ['no Authorization header', {}],
  ['an unknown token', { authorization: 'Bearer not-a-known-token' }],
  ['a token without the Bearer scheme', { authorization: TOKEN_A }],
  ['another scheme', { authorization: `Basic ${TOKEN_A}` }],
  ['the scheme without a token', { authorization: 'Bearer ' }],
  ['extra text after the token', { authorization: `Bearer ${TOKEN_A} extra` }],
  ['an inherited object key as token', { authorization: 'Bearer constructor' }],
];

const PROTECTED_ROUTES = [
  { method: 'GET', url: '/appointments/99999999-9999-4999-8999-999999999999' },
  { method: 'GET', url: `/doctors/${DOCTOR_1}/appointments` },
  { method: 'POST', url: '/appointments/99999999-9999-4999-8999-999999999999/cancel' },
] as const;

describe('authentication (behavioral-contract §1, ADR-0003)', () => {
  it.each(PROTECTED_ROUTES)('$method $url without a token → 401 UNAUTHENTICATED (before the id is validated)', async (route) => {
    const { app } = makeHttpHarness();

    const response = await app.inject({ ...route, url: route.url.replace('99999999-9999', 'not-a-uuid') });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ success: false, data: null, error: { code: 'UNAUTHENTICATED' } });
  });

  it.each(UNRESOLVABLE_IDENTITIES)('rejects %s with 401 UNAUTHENTICATED and persists nothing', async (_case, headers) => {
    const { app, repository } = makeHttpHarness();

    const response = await app.inject({ method: 'POST', url: '/appointments', headers, payload: VALID_BODY });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: { code: 'UNAUTHENTICATED', message: expect.any(String) as unknown },
    });
    expect(await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1)).toEqual([]);
  });

  // §1: the scheme is compared case-insensitively (RFC 9110 §11.1); the token itself is not.
  it.each(['bearer', 'BEARER', 'BeArEr'])('accepts the scheme spelled %j and books for the token\'s tenant', async (scheme) => {
    const { app, repository } = makeHttpHarness();

    const response = await app.inject({ method: 'POST', url: '/appointments', headers: { authorization: `${scheme} ${TOKEN_A}` }, payload: VALID_BODY });

    expect(response.statusCode).toBe(201);
    expect(await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1)).toHaveLength(1);
  });

  it('compares the token case-sensitively: an upper-cased token is unknown → 401', async () => {
    const { app } = makeHttpHarness();

    const response = await app.inject({ method: 'POST', url: '/appointments', headers: { authorization: `Bearer ${TOKEN_A.toUpperCase()}` }, payload: VALID_BODY });

    expect(response.statusCode).toBe(401);
  });
});
