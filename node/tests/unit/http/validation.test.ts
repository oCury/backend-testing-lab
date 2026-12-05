import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, TENANT_A } from '../../support/fixtures.ts';
import { AUTH_A, makeHttpHarness } from '../../support/http-harness.ts';

const VALID = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' } as const;

function without(field: keyof typeof VALID): Record<string, unknown> {
  return Object.fromEntries(Object.entries(VALID).filter(([key]) => key !== field));
}

const INVALID_BODIES: readonly (readonly [string, unknown])[] = [
  ['doctor_id missing', without('doctor_id')],
  ['patient_id missing', without('patient_id')],
  ['scheduled_at missing', without('scheduled_at')],
  ['tenant_id supplied (never accepted from a body)', { ...VALID, tenant_id: TENANT_A }],
  ['an unknown extra field', { ...VALID, notes: 'hello' }],
  ['doctor_id is a number', { ...VALID, doctor_id: 42 }],
  ['patient_id is null', { ...VALID, patient_id: null }],
  ['scheduled_at is epoch milliseconds', { ...VALID, scheduled_at: 1_894_716_000_000 }],
  ['doctor_id is not a UUID', { ...VALID, doctor_id: 'doctor-1' }],
  ['patient_id is a UUID missing a digit', { ...VALID, patient_id: '22222222-2222-4222-8222-22222222222' }],
  ['doctor_id is a UUID in braces', { ...VALID, doctor_id: `{${DOCTOR_1}}` }],
  ['scheduled_at without an offset', { ...VALID, scheduled_at: '2030-01-15T14:00:00' }],
  ['scheduled_at with 4 fractional digits', { ...VALID, scheduled_at: '2030-01-15T14:00:00.0000Z' }],
  ['scheduled_at is a date only', { ...VALID, scheduled_at: '2030-01-15' }],
  ['scheduled_at with a space instead of T', { ...VALID, scheduled_at: '2030-01-15 14:00:00Z' }],
  ['scheduled_at on a day that does not exist', { ...VALID, scheduled_at: '2030-02-30T14:00:00Z' }],
  ['scheduled_at at hour 24', { ...VALID, scheduled_at: '2030-01-15T24:00:00Z' }],
  ['scheduled_at with an out-of-range offset', { ...VALID, scheduled_at: '2030-01-15T14:00:00+24:00' }],
  ['the body is an array', [VALID]],
  ['the body is null', null],
  ['the body is a JSON string', 'appointment'],
];

describe('POST /appointments: schema validation (behavioral-contract §2, §5 VALIDATION_FAILED)', () => {
  it.each(INVALID_BODIES)('%s → 400 VALIDATION_FAILED, nothing persisted, no notification', async (_case, body) => {
    const { app, repository, notifier } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: { ...AUTH_A, 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: { code: 'VALIDATION_FAILED', message: expect.any(String) as unknown },
    });
    expect(await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1)).toEqual([]);
    expect(notifier.calls).toEqual([]);
  });

  it('validates the schema before the domain rules: a malformed doctor_id with a past time is VALIDATION_FAILED', async () => {
    const { app } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: AUTH_A,
      payload: { ...VALID, doctor_id: 'nope', scheduled_at: '2020-01-01T00:00:00Z' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
  });
});
