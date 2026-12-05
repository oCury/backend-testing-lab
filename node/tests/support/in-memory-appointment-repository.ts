import type { AppointmentRepository, CancelOutcome } from '../../src/application/ports.ts';
import type { Appointment } from '../../src/domain/appointment.ts';
import { AppointmentStatus } from '../../src/domain/appointment-status.ts';
import { SlotUnavailableError } from '../../src/domain/errors.ts';
import type { AppointmentId, DoctorId, TenantId } from '../../src/domain/ids.ts';

// Fake (docs/testing-strategy.md §2): a working, simplified repository kept honest by the contract suite.
export class InMemoryAppointmentRepository implements AppointmentRepository {
  #rows: ReadonlyMap<AppointmentId, Appointment> = new Map();

  create(appointment: Appointment): Promise<void> {
    if (this.#rows.has(appointment.id)) {
      // Mirrors a primary-key violation: an unexpected error, deliberately not a slot conflict.
      return Promise.reject(new Error(`duplicate appointment id ${appointment.id}`));
    }
    if (this.#hasActiveInSlot(appointment)) {
      return Promise.reject(new SlotUnavailableError());
    }
    this.#rows = new Map(this.#rows).set(appointment.id, appointment);
    return Promise.resolve();
  }

  findById(tenantId: TenantId, id: AppointmentId): Promise<Appointment | null> {
    const row = this.#rows.get(id);
    return Promise.resolve(row?.tenantId === tenantId ? row : null);
  }

  listScheduledForDoctor(tenantId: TenantId, doctorId: DoctorId): Promise<Appointment[]> {
    const scheduled = [...this.#rows.values()].filter(
      (row) => row.tenantId === tenantId && row.doctorId === doctorId && row.status === AppointmentStatus.Scheduled,
    );
    return Promise.resolve(scheduled.toSorted((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()));
  }

  cancelIfScheduled(tenantId: TenantId, id: AppointmentId): Promise<CancelOutcome> {
    const row = this.#rows.get(id);
    if (row?.tenantId !== tenantId) {
      return Promise.resolve({ kind: 'not_found' });
    }
    return Promise.resolve(this.#compareAndSetCancelled(row));
  }

  // Mirrors `UPDATE … SET status = 'cancelled' WHERE … AND status = 'scheduled'` plus the follow-up read.
  #compareAndSetCancelled(row: Appointment): CancelOutcome {
    switch (row.status) {
      case AppointmentStatus.Scheduled: {
        const { appointment } = row.cancel();
        this.#rows = new Map(this.#rows).set(appointment.id, appointment);
        return { kind: 'cancelled', appointment };
      }
      case AppointmentStatus.Cancelled:
        return { kind: 'already_cancelled', appointment: row };
      case AppointmentStatus.Completed:
        return { kind: 'not_cancellable', appointment: row };
    }
  }

  // Same predicate as the unique_active_appointment partial index (docs/architecture.md §5).
  #hasActiveInSlot(candidate: Appointment): boolean {
    if (candidate.status !== AppointmentStatus.Scheduled) {
      return false;
    }
    return [...this.#rows.values()].some(
      (row) =>
        row.status === AppointmentStatus.Scheduled &&
        row.tenantId === candidate.tenantId &&
        row.doctorId === candidate.doctorId &&
        row.scheduledAt.getTime() === candidate.scheduledAt.getTime(),
    );
  }
}
