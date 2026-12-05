import { describe, expect, it } from 'vitest';
import { AppointmentStatus } from '../../../src/domain/appointment-status.ts';
import { DOCTOR_1, PATIENT_1, storedAppointment } from '../../support/fixtures.ts';
import { AUTH_A, AUTH_B, makeHttpHarness, type HttpHarness } from '../../support/http-harness.ts';

interface DomainErrorCase {
  readonly name: string;
  readonly status: number;
  readonly code: string;
  readonly act: (harness: HttpHarness) => Promise<{ statusCode: number; json: () => unknown }>;
}

const createAt = (scheduledAt: string) => (harness: HttpHarness) =>
  harness.app.inject({
    method: 'POST',
    url: '/appointments',
    headers: AUTH_A,
    payload: { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: scheduledAt },
  });

// The clock of the harness is 2030-01-15T13:00:00.000Z.
const CASES: readonly DomainErrorCase[] = [
  { name: 'BR2: scheduled_at equal to now', status: 400, code: 'SCHEDULED_AT_NOT_IN_FUTURE', act: createAt('2030-01-15T13:00:00Z') },
  { name: 'BR2: scheduled_at in the past', status: 400, code: 'SCHEDULED_AT_NOT_IN_FUTURE', act: createAt('2030-01-15T12:45:00Z') },
  { name: 'D1: scheduled_at off the 15-minute grid', status: 400, code: 'SCHEDULED_AT_NOT_ALIGNED', act: createAt('2030-01-15T14:10:00Z') },
  {
    name: 'order: past AND misaligned reports the future rule first',
    status: 400,
    code: 'SCHEDULED_AT_NOT_IN_FUTURE',
    act: createAt('2030-01-15T12:10:00Z'),
  },
  {
    name: 'BR3: the slot is already taken in this tenant',
    status: 409,
    code: 'SLOT_UNAVAILABLE',
    act: async (harness) => {
      await harness.repository.create(storedAppointment());
      return createAt('2030-01-15T14:00:00Z')(harness);
    },
  },
  {
    name: 'BR5: cancelling a completed appointment',
    status: 409,
    code: 'INVALID_STATE_TRANSITION',
    act: async (harness) => {
      const completed = storedAppointment({ status: AppointmentStatus.Completed });
      await harness.repository.create(completed);
      return harness.app.inject({ method: 'POST', url: `/appointments/${completed.id}/cancel`, headers: AUTH_A });
    },
  },
];

describe('domain errors → status + stable code (ADR-0010, one table)', () => {
  it.each(CASES)('$name → $status $code, and no notification', async ({ status, code, act }) => {
    const harness = makeHttpHarness();

    const response = await act(harness);

    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ success: false, data: null, error: { code, message: expect.any(String) as unknown } });
    expect(harness.notifier.calls).toEqual([]);
  });

  it("BR7: cancelling an unknown id and another tenant's id give byte-identical 404s, and A's appointment stays scheduled", async () => {
    const harness = makeHttpHarness();
    const ofTenantA = storedAppointment();
    await harness.repository.create(ofTenantA);

    const unknown = await harness.app.inject({
      method: 'POST',
      url: '/appointments/99999999-9999-4999-8999-999999999999/cancel',
      headers: AUTH_B,
    });
    const crossTenant = await harness.app.inject({ method: 'POST', url: `/appointments/${ofTenantA.id}/cancel`, headers: AUTH_B });

    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: { code: 'APPOINTMENT_NOT_FOUND' } });
    expect(crossTenant.body).toBe(unknown.body);
    expect((await harness.repository.findById(ofTenantA.tenantId, ofTenantA.id))?.status).toBe(AppointmentStatus.Scheduled);
    expect(harness.notifier.calls).toEqual([]);
  });
});
