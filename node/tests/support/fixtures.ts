import { Appointment } from '../../src/domain/appointment.ts';
import { AppointmentStatus } from '../../src/domain/appointment-status.ts';

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const DOCTOR_1 = '11111111-1111-4111-8111-111111111111';
export const DOCTOR_2 = '44444444-4444-4444-8444-444444444444';
export const PATIENT_1 = '22222222-2222-4222-8222-222222222222';

export const SLOT_14_00 = new Date('2030-01-15T14:00:00.000Z');

interface AppointmentOverrides {
  readonly id?: string;
  readonly tenantId?: string;
  readonly doctorId?: string;
  readonly scheduledAt?: Date;
  readonly status?: AppointmentStatus;
}

// Repository-level fixture: bypasses the creation rules on purpose (storage does not re-check them).
export function storedAppointment(overrides: AppointmentOverrides = {}): Appointment {
  return Appointment.restore({
    id: overrides.id ?? crypto.randomUUID(),
    tenantId: overrides.tenantId ?? TENANT_A,
    doctorId: overrides.doctorId ?? DOCTOR_1,
    patientId: PATIENT_1,
    scheduledAt: overrides.scheduledAt ?? SLOT_14_00,
    status: overrides.status ?? AppointmentStatus.Scheduled,
  });
}

// Value view of an appointment. Needed because `scheduledAt` lives in a private field, which
// structural equality (`toEqual`) cannot see.
export function view(appointment: Appointment) {
  return {
    id: appointment.id,
    tenantId: appointment.tenantId,
    doctorId: appointment.doctorId,
    patientId: appointment.patientId,
    scheduledAt: appointment.scheduledAt.toISOString(),
    status: appointment.status,
  };
}
