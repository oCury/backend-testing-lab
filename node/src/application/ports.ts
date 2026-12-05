import type { Appointment } from '../domain/appointment.ts';
import type { AppointmentId, DoctorId, TenantId } from '../domain/ids.ts';

// The application layer owns its ports; infrastructure implements them (docs/architecture.md §3).

export interface Clock {
  now(): Date;
}

// Result of the atomic compare-and-set cancel (ADR-0004).
export type CancelOutcome =
  | { readonly kind: 'cancelled'; readonly appointment: Appointment }
  | { readonly kind: 'already_cancelled'; readonly appointment: Appointment }
  | { readonly kind: 'not_cancellable'; readonly appointment: Appointment }
  | { readonly kind: 'not_found' };

export interface AppointmentRepository {
  // Throws SlotUnavailableError when an active appointment exists for (tenant, doctor, scheduledAt).
  create(appointment: Appointment): Promise<void>;
  findById(tenantId: TenantId, id: AppointmentId): Promise<Appointment | null>;
  // Only `scheduled` appointments, ordered by scheduledAt ascending.
  listScheduledForDoctor(tenantId: TenantId, doctorId: DoctorId): Promise<Appointment[]>;
  cancelIfScheduled(tenantId: TenantId, id: AppointmentId): Promise<CancelOutcome>;
}

export interface NotificationService {
  requestConfirmation(appointment: Appointment): Promise<void>;
  requestCancellationNotice(appointment: Appointment): Promise<void>;
}

export interface Logger {
  error(message: string, context: Readonly<Record<string, unknown>>): void;
}
