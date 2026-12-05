import { describe, expect, it } from 'vitest';
import { type AppointmentRow, toAppointment } from '../../../src/infrastructure/appointment-row.ts';
import { DOCTOR_1, PATIENT_1, SLOT_14_00, TENANT_A } from '../../support/fixtures.ts';

const ROW: AppointmentRow = {
  id: '33333333-3333-4333-8333-333333333333',
  tenant_id: TENANT_A,
  doctor_id: DOCTOR_1,
  patient_id: PATIENT_1,
  scheduled_at: SLOT_14_00,
  status: 'completed',
};

describe('toAppointment (row → entity)', () => {
  it('rehydrates every column, including the stored status', () => {
    const appointment = toAppointment(ROW);

    expect(appointment).toMatchObject({ id: ROW.id, tenantId: TENANT_A, doctorId: DOCTOR_1, patientId: PATIENT_1 });
    expect(appointment.status).toBe('completed');
    expect(appointment.scheduledAt.toISOString()).toBe(SLOT_14_00.toISOString());
  });

  it('rejects a status the domain does not know instead of casting it', () => {
    expect(() => toAppointment({ ...ROW, status: 'pending' })).toThrow(/unknown status in storage: pending/);
  });
});
