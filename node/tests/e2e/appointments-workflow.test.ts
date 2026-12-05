import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, TENANT_A } from '../support/fixtures.ts';
import { call } from './support/http-client.ts';
import { TOKEN_A, useE2eServer } from './support/e2e-server.ts';

interface AppointmentData {
  readonly id: string;
  readonly doctor_id: string;
  readonly patient_id: string;
  readonly scheduled_at: string;
  readonly status: string;
}

interface Envelope<T> {
  readonly success: boolean;
  readonly data: T;
  readonly error: unknown;
}

// FR09 / spec §8.3: create, retrieve, list and cancel through HTTP, against PostgreSQL 16.
describe('E2E: appointment workflow over HTTP', () => {
  const server = useE2eServer();
  const api = (method: string, path: string, json?: unknown) =>
    call(server().baseUrl, method, path, { token: TOKEN_A, ...(json === undefined ? {} : { json }) });

  async function storedRows(): Promise<{ id: string; tenant_id: string; status: string }[]> {
    const { rows } = await server().database.pool.query<{ id: string; tenant_id: string; status: string }>(
      'SELECT id, tenant_id, status FROM appointments ORDER BY scheduled_at, status DESC',
    );
    return rows;
  }

  it('creates, reads, lists, cancels (twice) and rebooks the slot; rows and notifications match', async () => {
    const book = (scheduledAt: string) => api('POST', '/appointments', { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: scheduledAt });

    const created = await book('2030-01-15T15:00:00+01:00');
    expect(created.status).toBe(201);
    const appointment = created.json<Envelope<AppointmentData>>().data;
    expect(created.json()).toEqual({
      success: true,
      data: { id: appointment.id, doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00.000Z', status: 'scheduled' },
      error: null,
    });
    expect(await storedRows()).toEqual([{ id: appointment.id, tenant_id: TENANT_A, status: 'scheduled' }]);

    const read = await api('GET', `/appointments/${appointment.id}`);
    expect(read.status).toBe(200);
    expect(read.json<Envelope<AppointmentData>>().data).toEqual(appointment);

    const later = (await book('2030-01-15T16:30:00Z')).json<Envelope<AppointmentData>>().data;
    const listed = await api('GET', `/doctors/${DOCTOR_1}/appointments`);
    expect(listed.status).toBe(200);
    expect(listed.json<Envelope<AppointmentData[]>>().data).toEqual([appointment, later]);

    const cancelled = await api('POST', `/appointments/${appointment.id}/cancel`);
    const cancelledAgain = await api('POST', `/appointments/${appointment.id}/cancel`);
    expect([cancelled.status, cancelledAgain.status]).toEqual([200, 200]);
    expect(cancelledAgain.json()).toEqual({ success: true, data: { ...appointment, status: 'cancelled' }, error: null });
    expect((await api('GET', `/doctors/${DOCTOR_1}/appointments`)).json<Envelope<AppointmentData[]>>().data).toEqual([later]);

    const rebooked = await book('2030-01-15T14:00:00Z');
    expect(rebooked.status).toBe(201);
    const rebookedId = rebooked.json<Envelope<AppointmentData>>().data.id;
    expect(rebookedId).not.toBe(appointment.id);
    expect(await storedRows()).toEqual([
      { id: rebookedId, tenant_id: TENANT_A, status: 'scheduled' },
      { id: appointment.id, tenant_id: TENANT_A, status: 'cancelled' },
      { id: later.id, tenant_id: TENANT_A, status: 'scheduled' },
    ]);

    const notified = (kind: 'confirmation' | 'cancellation_notice') => server().notifier.callsOf(kind).map((c) => c.appointmentId);
    expect(notified('confirmation')).toEqual([appointment.id, later.id, rebookedId]);
    expect(notified('cancellation_notice')).toEqual([appointment.id]);
  });

  // §1 over a real socket: the Bearer scheme is case-insensitive, the tenant comes from the token.
  it('accepts the Bearer scheme in lower case and stores the row under the token\'s tenant', async () => {
    const response = await call(server().baseUrl, 'POST', '/appointments', {
      headers: { authorization: `bearer ${TOKEN_A}` },
      json: { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' },
    });

    expect(response.status).toBe(201);
    expect((await storedRows()).map((row) => row.tenant_id)).toEqual([TENANT_A]);
  });
});
