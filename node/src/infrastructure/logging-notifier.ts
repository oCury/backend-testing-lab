import type { NotificationService } from '../application/ports.ts';
import type { Appointment } from '../domain/appointment.ts';

export interface InfoLogger {
  info(message: string, context: Readonly<Record<string, unknown>>): void;
}

// Stands in for email delivery (spec §8.3): it only records that a message was requested.
export class LoggingNotifier implements NotificationService {
  readonly #logger: InfoLogger;

  constructor(logger: InfoLogger) {
    this.#logger = logger;
  }

  requestConfirmation(appointment: Appointment): Promise<void> {
    return this.#log('confirmation', appointment);
  }

  requestCancellationNotice(appointment: Appointment): Promise<void> {
    return this.#log('cancellation_notice', appointment);
  }

  #log(notification: 'confirmation' | 'cancellation_notice', appointment: Appointment): Promise<void> {
    this.#logger.info(`${notification} requested (email stand-in: logged, not sent)`, {
      notification,
      appointmentId: appointment.id,
      tenantId: appointment.tenantId,
      doctorId: appointment.doctorId,
      patientId: appointment.patientId,
      scheduledAt: appointment.scheduledAt.toISOString(),
    });
    return Promise.resolve();
  }
}
