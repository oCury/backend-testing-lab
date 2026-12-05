import { randomUUID } from 'node:crypto';
import { Appointment } from '../domain/appointment.ts';
import { AppointmentStatus } from '../domain/appointment-status.ts';
import { AppointmentNotFoundError, InvalidStateTransitionError } from '../domain/errors.ts';
import type { AppointmentId, DoctorId, PatientId, TenantId } from '../domain/ids.ts';
import type { AppointmentRepository, Clock, Logger, NotificationService } from './ports.ts';

export interface AppointmentServiceDependencies {
  readonly repository: AppointmentRepository;
  readonly notifier: NotificationService;
  readonly clock: Clock;
  readonly logger: Logger;
}

export interface CreateAppointmentCommand {
  readonly tenantId: TenantId;
  readonly doctorId: DoctorId;
  readonly patientId: PatientId;
  readonly scheduledAt: Date;
}

type NotificationKind = 'confirmation' | 'cancellation_notice';

export class AppointmentService {
  readonly #deps: AppointmentServiceDependencies;

  constructor(deps: AppointmentServiceDependencies) {
    this.#deps = deps;
  }

  // Persist first, notify after; a notification failure never undoes or fails the booking (ADR-0005).
  async create(command: CreateAppointmentCommand): Promise<Appointment> {
    const appointment = Appointment.schedule({ ...command, id: randomUUID() }, this.#deps.clock.now());
    await this.#deps.repository.create(appointment);
    await this.#notifyBestEffort('confirmation', appointment);
    return appointment;
  }

  async getById(tenantId: TenantId, id: AppointmentId): Promise<Appointment> {
    const found = await this.#deps.repository.findById(tenantId, id);
    if (!found) {
      throw new AppointmentNotFoundError();
    }
    return found;
  }

  listScheduledForDoctor(tenantId: TenantId, doctorId: DoctorId): Promise<Appointment[]> {
    return this.#deps.repository.listScheduledForDoctor(tenantId, doctorId);
  }

  // Compare-and-set in storage; only the request that performed the transition notifies (ADR-0004).
  async cancel(tenantId: TenantId, id: AppointmentId): Promise<Appointment> {
    const outcome = await this.#deps.repository.cancelIfScheduled(tenantId, id);
    switch (outcome.kind) {
      case 'cancelled':
        await this.#notifyBestEffort('cancellation_notice', outcome.appointment);
        return outcome.appointment;
      case 'already_cancelled':
        return outcome.appointment;
      case 'not_cancellable':
        throw new InvalidStateTransitionError(outcome.appointment.status, AppointmentStatus.Cancelled);
      case 'not_found':
        throw new AppointmentNotFoundError();
    }
  }

  async #notifyBestEffort(kind: NotificationKind, appointment: Appointment): Promise<void> {
    try {
      await (kind === 'confirmation'
        ? this.#deps.notifier.requestConfirmation(appointment)
        : this.#deps.notifier.requestCancellationNotice(appointment));
    } catch (error) {
      this.#deps.logger.error(`appointment ${kind} request failed`, {
        notification: kind,
        appointmentId: appointment.id,
        tenantId: appointment.tenantId,
        error,
      });
    }
  }
}
