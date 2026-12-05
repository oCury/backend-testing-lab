import { AppointmentStatus } from './appointment-status.ts';
import { InvalidStateTransitionError, ScheduledAtNotAlignedError, ScheduledAtNotInFutureError } from './errors.ts';
import type { AppointmentId, DoctorId, PatientId, TenantId } from './ids.ts';
import { isAlignedToSlotGrid, SLOT_MINUTES } from './slot-grid.ts';

export interface NewAppointment {
  readonly id: AppointmentId;
  readonly tenantId: TenantId;
  readonly doctorId: DoctorId;
  readonly patientId: PatientId;
  readonly scheduledAt: Date;
}

export interface AppointmentProps extends NewAppointment {
  readonly status: AppointmentStatus;
}

export interface CancelResult {
  readonly appointment: Appointment;
  // true only when this call moved the appointment from scheduled to cancelled (ADR-0004).
  readonly transitioned: boolean;
}

export class Appointment {
  readonly id: AppointmentId;
  readonly tenantId: TenantId;
  readonly doctorId: DoctorId;
  readonly patientId: PatientId;
  readonly status: AppointmentStatus;
  readonly #scheduledAtMs: number;

  private constructor(props: AppointmentProps) {
    this.id = props.id;
    this.tenantId = props.tenantId;
    this.doctorId = props.doctorId;
    this.patientId = props.patientId;
    this.status = props.status;
    this.#scheduledAtMs = props.scheduledAt.getTime();
    Object.freeze(this);
  }

  // Date is mutable, so the entity keeps epoch milliseconds and hands out a fresh copy.
  get scheduledAt(): Date {
    return new Date(this.#scheduledAtMs);
  }

  static schedule(input: NewAppointment, now: Date): Appointment {
    if (input.scheduledAt.getTime() <= now.getTime()) {
      throw new ScheduledAtNotInFutureError(input.scheduledAt, now);
    }
    if (!isAlignedToSlotGrid(input.scheduledAt)) {
      throw new ScheduledAtNotAlignedError(input.scheduledAt, SLOT_MINUTES);
    }
    return new Appointment({ ...input, status: AppointmentStatus.Scheduled });
  }

  // Rehydrates an appointment that already exists (e.g. loaded from storage).
  static restore(props: AppointmentProps): Appointment {
    return new Appointment(props);
  }

  // Transition table (ADR-0004). The switch is exhaustive: a new status is a compile error here.
  cancel(): CancelResult {
    switch (this.status) {
      case AppointmentStatus.Scheduled:
        return { appointment: this.withStatus(AppointmentStatus.Cancelled), transitioned: true };
      case AppointmentStatus.Cancelled:
        return { appointment: this, transitioned: false };
      case AppointmentStatus.Completed:
        throw new InvalidStateTransitionError(this.status, AppointmentStatus.Cancelled);
    }
  }

  private withStatus(status: AppointmentStatus): Appointment {
    return new Appointment({ ...this.toProps(), status });
  }

  private toProps(): AppointmentProps {
    return {
      id: this.id,
      tenantId: this.tenantId,
      doctorId: this.doctorId,
      patientId: this.patientId,
      scheduledAt: this.scheduledAt,
      status: this.status,
    };
  }
}
