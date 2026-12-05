import type { Appointment } from '../domain/appointment.ts';

// Wire representation (behavioral-contract §2): snake_case, never tenant_id, timestamps always
// `YYYY-MM-DDTHH:mm:ss.sssZ` (toISOString always prints milliseconds in UTC).
export interface AppointmentDto {
  readonly id: string;
  readonly doctor_id: string;
  readonly patient_id: string;
  readonly scheduled_at: string;
  readonly status: string;
}

export function toAppointmentDto(appointment: Appointment): AppointmentDto {
  return {
    id: appointment.id,
    doctor_id: appointment.doctorId,
    patient_id: appointment.patientId,
    scheduled_at: appointment.scheduledAt.toISOString(),
    status: appointment.status,
  };
}
