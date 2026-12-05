import { describe, expect, it } from 'vitest';
import { expectSuccess, LOWER_CASE_UUID_V4, OUTPUT_TIMESTAMP } from '../support/assertions.ts';
import { insertCompleted, rowsOfTenant } from '../support/database.ts';
import { booking, DOCTOR_1, DOCTOR_2, PATIENT_1, TENANT_A, TOKEN_A } from '../support/fixtures.ts';
import { type AppointmentData, call, dataOf } from '../support/http.ts';
import { useServer } from '../support/use-server.ts';

const COMPLETED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

// Behavioral-contract §4: every endpoint's success path, its data and its representation (§2).
describe('conformance: endpoints (contract §4) and data representation (§2)', () => {
  const ctx = useServer();
  const api = (method: string, path: string, json?: unknown) => call(ctx().baseUrl, method, path, { token: TOKEN_A, ...(json === undefined ? {} : { json }) });
  const book = async (scheduledAt: string, doctorId = DOCTOR_1): Promise<AppointmentData> => dataOf(await api('POST', '/appointments', booking(scheduledAt, doctorId)));

  it('POST /appointments → 201 with a server-generated lower-case v4 id, snake_case fields, status scheduled, no tenant_id (BR1)', async () => {
    const response = await api('POST', '/appointments', booking('2030-01-15T14:00:00Z'));

    const data = dataOf(response);
    expectSuccess(response, 201, { id: data.id, doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00.000Z', status: 'scheduled' });
    expect(data.id).toMatch(LOWER_CASE_UUID_V4);
    expect(response.text).not.toContain('tenant_id');
    expect(await rowsOfTenant(ctx().pool, TENANT_A)).toEqual([{ id: data.id, status: 'scheduled' }]);
  });

  it.each([
    ['2030-01-15T16:00:00+02:00', '2030-01-15T14:00:00.000Z'],
    ['2030-01-15T09:15:00.000-05:00', '2030-01-15T14:15:00.000Z'],
    ['2030-01-15T14:30:00.0Z', '2030-01-15T14:30:00.000Z'],
    ['2030-01-15T14:45:00+00:00', '2030-01-15T14:45:00.000Z'],
    // The last slot whose UTC instant still has a four-digit year (§2 timestamp rule 5).
    ['9999-12-31T23:45:00Z', '9999-12-31T23:45:00.000Z'],
    ['9999-12-31T22:45:00-01:00', '9999-12-31T23:45:00.000Z'],
    ['2030-01-16T14:14:00+23:59', '2030-01-15T14:15:00.000Z'],
  ])('normalizes scheduled_at %s to UTC with milliseconds: %s', async (input, output) => {
    const response = await api('POST', '/appointments', booking(input));

    expect(response.status).toBe(201);
    expect(dataOf(response).scheduled_at).toBe(output);
  });

  it('accepts upper-case UUIDs in the body and in the path, and answers with the lower-case form', async () => {
    const upperDoctor = 'ABCDEF01-2345-4678-89AB-CDEF01234567';

    const created = dataOf(await api('POST', '/appointments', { doctor_id: upperDoctor, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' }));
    const read = await api('GET', `/appointments/${created.id.toUpperCase()}`);
    const listed = await api('GET', `/doctors/${upperDoctor}/appointments`);

    expect(created.doctor_id).toBe(upperDoctor.toLowerCase());
    expectSuccess(read, 200, created);
    expectSuccess(listed, 200, [created]);
  });

  it('GET /appointments/:id → 200 with the appointment in any status', async () => {
    const scheduled = await book('2030-01-15T14:00:00Z');
    const cancelled = dataOf(await api('POST', `/appointments/${(await book('2030-01-15T15:00:00Z')).id}/cancel`));
    await insertCompleted(ctx().pool, COMPLETED_ID);

    const responses = await Promise.all([scheduled.id, cancelled.id, COMPLETED_ID].map((id) => api('GET', `/appointments/${id}`)));

    expectSuccess(responses[0]!, 200, scheduled);
    expectSuccess(responses[1]!, 200, { ...cancelled, status: 'cancelled' });
    expectSuccess(responses[2]!, 200, {
      id: COMPLETED_ID,
      doctor_id: DOCTOR_1,
      patient_id: PATIENT_1,
      scheduled_at: '2030-01-15T10:00:00.000Z',
      status: 'completed',
    });
  });

  it("GET /doctors/:id/appointments → 200 with only that doctor's scheduled appointments, ascending by scheduled_at", async () => {
    const late = await book('2030-01-15T17:00:00Z');
    const early = await book('2030-01-15T14:00:00Z');
    const middle = await book('2030-01-15T15:30:00Z');
    await api('POST', `/appointments/${(await book('2030-01-15T16:00:00Z')).id}/cancel`);
    await insertCompleted(ctx().pool, COMPLETED_ID);
    await book('2030-01-15T14:00:00Z', DOCTOR_2);

    const response = await api('GET', `/doctors/${DOCTOR_1}/appointments`);

    expectSuccess(response, 200, [early, middle, late]);
  });

  it('GET /doctors/:id/appointments → 200 with an empty array for a doctor without appointments', async () => {
    const response = await api('GET', `/doctors/${DOCTOR_2}/appointments`);

    expectSuccess(response, 200, []);
  });

  it('POST /appointments/:id/cancel → 200 with status cancelled; the slot can then be booked again with a new id (BR5, BR6)', async () => {
    const original = await book('2030-01-15T14:00:00Z');

    const cancelled = await api('POST', `/appointments/${original.id}/cancel`);
    const rebooked = await api('POST', '/appointments', booking('2030-01-15T14:00:00Z'));

    expectSuccess(cancelled, 200, { ...original, status: 'cancelled' });
    expect(rebooked.status).toBe(201);
    expect(dataOf(rebooked).id).not.toBe(original.id);
    expect(await rowsOfTenant(ctx().pool, TENANT_A)).toEqual([
      { id: dataOf(rebooked).id, status: 'scheduled' },
      { id: original.id, status: 'cancelled' },
    ]);
  });

  it('formats every timestamp it returns as YYYY-MM-DDTHH:mm:ss.sssZ', async () => {
    await book('2030-01-15T20:00:00+05:30');
    await book('2030-01-15T23:45:00-03:00');

    const listed = dataOf<AppointmentData[]>(await api('GET', `/doctors/${DOCTOR_1}/appointments`));

    expect(listed).toHaveLength(2);
    for (const appointment of listed) {
      expect(appointment.scheduled_at).toMatch(OUTPUT_TIMESTAMP);
    }
  });
});
