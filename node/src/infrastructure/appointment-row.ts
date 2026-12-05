import { Appointment } from '../domain/appointment.ts';
import { AppointmentStatus } from '../domain/appointment-status.ts';

// Column list shared by every SELECT/RETURNING so the row shape cannot drift between queries.
export const APPOINTMENT_COLUMNS = 'id, tenant_id, doctor_id, patient_id, scheduled_at, status';

export interface AppointmentRow {
  readonly id: string;
  readonly tenant_id: string;
  readonly doctor_id: string;
  readonly patient_id: string;
  readonly scheduled_at: Date; // pg parses TIMESTAMPTZ into an absolute instant
  readonly status: string;
}

const KNOWN_STATUSES: ReadonlySet<string> = new Set(Object.values(AppointmentStatus));

function isAppointmentStatus(value: string): value is AppointmentStatus {
  return KNOWN_STATUSES.has(value);
}

// Storage is external data: an unexpected status is a loud error, never a silent cast.
export function toAppointment(row: AppointmentRow): Appointment {
  if (!isAppointmentStatus(row.status)) {
    throw new Error(`appointment ${row.id} has an unknown status in storage: ${row.status}`);
  }
  return Appointment.restore({
    id: row.id,
    tenantId: row.tenant_id,
    doctorId: row.doctor_id,
    patientId: row.patient_id,
    scheduledAt: row.scheduled_at,
    status: row.status,
  });
}
