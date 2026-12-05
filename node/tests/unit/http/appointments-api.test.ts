import { describe, expect, it } from 'vitest';
import { AppointmentStatus } from '../../../src/domain/appointment-status.ts';
import { DOCTOR_1, DOCTOR_2, PATIENT_1, storedAppointment, TENANT_A, TENANT_B } from '../../support/fixtures.ts';
import { AUTH_A, AUTH_B, makeHttpHarness } from '../../support/http-harness.ts';
import { RecordingNotifier } from '../../support/recording-notifier.ts';

const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';
// Over the POST /appointments body limit (1 MiB): the limit does not apply to the ignored cancel body.
const OVER_ONE_MIB = 1_048_576 + 100_000;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const VALID_BODY = {
  doctor_id: DOCTOR_1,
  patient_id: PATIENT_1,
  scheduled_at: '2030-01-15T14:00:00Z',
} as const;

describe('POST /appointments', () => {
  it('creates an appointment: 201, success envelope, snake_case data, ms-precision UTC timestamp', async () => {
    const { app, repository } = makeHttpHarness();

    const response = await app.inject({ method: 'POST', url: '/appointments', headers: AUTH_A, payload: VALID_BODY });

    expect(response.statusCode).toBe(201);
    const body = response.json<{ success: boolean; data: Record<string, unknown>; error: unknown }>();
    expect(body).toEqual({
      success: true,
      data: {
        id: expect.stringMatching(UUID_V4) as unknown,
        doctor_id: DOCTOR_1,
        patient_id: PATIENT_1,
        scheduled_at: '2030-01-15T14:00:00.000Z',
        status: 'scheduled',
      },
      error: null,
    });
    const stored = await repository.findById(TENANT_A, String(body.data.id));
    expect(stored?.tenantId).toBe(TENANT_A);
  });
});

describe('POST /appointments: best-effort confirmation (BR9, ADR-0005)', () => {
  it('still answers 201 when the confirmation request fails, and logs the failure', async () => {
    const notifier = new RecordingNotifier({ failWith: new Error('smtp relay unreachable') });
    const { app, repository, logger } = makeHttpHarness({ notifier });

    const response = await app.inject({ method: 'POST', url: '/appointments', headers: AUTH_A, payload: VALID_BODY });

    expect(response.statusCode).toBe(201);
    const { data } = response.json<{ data: { id: string } }>();
    expect(await repository.findById(TENANT_A, data.id)).not.toBeNull();
    expect(notifier.callsOf('confirmation')).toHaveLength(1);
    expect(logger.entries).toEqual([
      expect.objectContaining({ level: 'error', context: expect.objectContaining({ appointmentId: data.id }) as unknown }),
    ]);
  });
});

describe('POST /appointments: normalization (behavioral-contract §2)', () => {
  it.each([
    ['+02:00', '2030-01-15T16:00:00+02:00'],
    ['-05:00 with milliseconds', '2030-01-15T09:00:00.000-05:00'],
    ['Z with one fractional zero', '2030-01-15T14:00:00.0Z'],
  ])('normalizes a scheduled_at with offset %s to UTC with milliseconds', async (_case, scheduledAt) => {
    const { app } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: AUTH_A,
      payload: { ...VALID_BODY, scheduled_at: scheduledAt },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ data: { scheduled_at: '2030-01-15T14:00:00.000Z' } });
  });

  it('does not drop fractional seconds: ".5" is off the slot grid (SCHEDULED_AT_NOT_ALIGNED)', async () => {
    const { app } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: AUTH_A,
      payload: { ...VALID_BODY, scheduled_at: '2030-01-15T14:00:00.5Z' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'SCHEDULED_AT_NOT_ALIGNED' } });
  });

  it('accepts upper-case UUIDs and answers in the lower-case canonical form', async () => {
    const { app } = makeHttpHarness();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: AUTH_A,
      payload: { ...VALID_BODY, doctor_id: 'ABCDEF01-2345-4678-89AB-CDEF01234567' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ data: { doctor_id: 'abcdef01-2345-4678-89ab-cdef01234567' } });
  });
});

describe('GET /appointments/:id', () => {
  it("returns the caller tenant's appointment in any status: 200 with the same representation", async () => {
    const { app, repository } = makeHttpHarness();
    const completed = storedAppointment({ status: AppointmentStatus.Completed });
    await repository.create(completed);

    const response = await app.inject({ method: 'GET', url: `/appointments/${completed.id}`, headers: AUTH_A });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      data: {
        id: completed.id,
        doctor_id: DOCTOR_1,
        patient_id: PATIENT_1,
        scheduled_at: '2030-01-15T14:00:00.000Z',
        status: 'completed',
      },
      error: null,
    });
  });
});

describe('BR7 at the HTTP layer: not found and another tenant are indistinguishable', () => {
  it("answers 404 APPOINTMENT_NOT_FOUND for an unknown id, and byte-for-byte the same for another tenant's id", async () => {
    const { app, repository } = makeHttpHarness();
    const ofTenantA = storedAppointment();
    await repository.create(ofTenantA);

    const unknown = await app.inject({ method: 'GET', url: `/appointments/${UNKNOWN_ID}`, headers: AUTH_B });
    const crossTenant = await app.inject({ method: 'GET', url: `/appointments/${ofTenantA.id}`, headers: AUTH_B });

    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({
      success: false,
      data: null,
      error: { code: 'APPOINTMENT_NOT_FOUND', message: expect.any(String) as unknown },
    });
    expect(crossTenant.statusCode).toBe(404);
    expect(crossTenant.body).toBe(unknown.body);
    expect(crossTenant.headers['content-type']).toBe(unknown.headers['content-type']);
  });
});

describe('GET /doctors/:id/appointments', () => {
  it("lists only the caller tenant's scheduled appointments for that doctor, ascending; [] when none", async () => {
    const { app, repository } = makeHttpHarness();
    const at15 = storedAppointment({ scheduledAt: new Date('2030-01-15T15:00:00.000Z') });
    const at14 = storedAppointment({ scheduledAt: new Date('2030-01-15T14:00:00.000Z') });
    const others = [
      storedAppointment({ scheduledAt: new Date('2030-01-15T13:30:00.000Z'), status: AppointmentStatus.Cancelled }),
      storedAppointment({ doctorId: DOCTOR_2 }),
      storedAppointment({ tenantId: TENANT_B }),
    ];
    for (const appointment of [at15, at14, ...others]) {
      await repository.create(appointment);
    }

    const response = await app.inject({ method: 'GET', url: `/doctors/${DOCTOR_1}/appointments`, headers: AUTH_A });
    const none = await app.inject({ method: 'GET', url: `/doctors/${UNKNOWN_ID}/appointments`, headers: AUTH_A });

    expect(response.statusCode).toBe(200);
    const body = response.json<{ success: boolean; data: { id: string; scheduled_at: string }[] }>();
    expect(body.success).toBe(true);
    expect(body.data.map((item) => [item.id, item.scheduled_at])).toEqual([
      [at14.id, '2030-01-15T14:00:00.000Z'],
      [at15.id, '2030-01-15T15:00:00.000Z'],
    ]);
    expect(none.statusCode).toBe(200);
    expect(none.json()).toEqual({ success: true, data: [], error: null });
  });
});

describe('POST /appointments/:id/cancel', () => {
  it('BR5: cancels a scheduled appointment (200, one notice); a repeated cancel is 200 with no second notice', async () => {
    const { app, repository, notifier } = makeHttpHarness();
    const scheduled = storedAppointment();
    await repository.create(scheduled);
    const cancel = { method: 'POST', url: `/appointments/${scheduled.id}/cancel`, headers: AUTH_A } as const;

    const first = await app.inject(cancel);
    const repeated = await app.inject(cancel);

    for (const response of [first, repeated]) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        success: true,
        data: {
          id: scheduled.id,
          doctor_id: DOCTOR_1,
          patient_id: PATIENT_1,
          scheduled_at: '2030-01-15T14:00:00.000Z',
          status: 'cancelled',
        },
        error: null,
      });
    }
    expect(notifier.callsOf('cancellation_notice').map((call) => call.appointmentId)).toEqual([scheduled.id]);
  });
});

describe('POST /appointments/:id/cancel ignores its request body (behavioral-contract §4.4)', () => {
  it.each([
    ['no body', {}, undefined],
    ['{}', { 'content-type': 'application/json' }, '{}'],
    ['an empty body declared as JSON', { 'content-type': 'application/json' }, ''],
    ['invalid JSON', { 'content-type': 'application/json' }, '{oops'],
    ['a text/plain body', { 'content-type': 'text/plain' }, 'please cancel'],
    ['a text/plain body over 1 MiB', { 'content-type': 'text/plain' }, 'x'.repeat(OVER_ONE_MIB)],
    ['a JSON body over 1 MiB', { 'content-type': 'application/json' }, `{"pad":"${'x'.repeat(OVER_ONE_MIB)}"}`],
  ])('with %s → 200 cancelled', async (_case, headers, payload) => {
    const { app, repository } = makeHttpHarness();
    const scheduled = storedAppointment();
    await repository.create(scheduled);

    const response = await app.inject({
      method: 'POST',
      url: `/appointments/${scheduled.id}/cancel`,
      headers: { ...AUTH_A, ...headers },
      ...(payload === undefined ? {} : { payload }),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ data: { status: 'cancelled' } });
  });
});
