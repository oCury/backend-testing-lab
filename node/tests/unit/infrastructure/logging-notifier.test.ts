import { describe, expect, it } from 'vitest';
import type { Appointment } from '../../../src/domain/appointment.ts';
import { AppointmentStatus } from '../../../src/domain/appointment-status.ts';
import { LoggingNotifier } from '../../../src/infrastructure/logging-notifier.ts';
import { DOCTOR_1, PATIENT_1, storedAppointment, TENANT_A } from '../../support/fixtures.ts';

interface InfoEntry {
  readonly message: string;
  readonly context: Readonly<Record<string, unknown>>;
}

function recordingInfoLogger() {
  const entries: InfoEntry[] = [];
  return { entries, info: (message: string, context: Readonly<Record<string, unknown>>) => entries.push({ message, context }) };
}

describe('LoggingNotifier (the email stand-in)', () => {
  it.each([
    ['confirmation', AppointmentStatus.Scheduled, (notifier: LoggingNotifier, a: Appointment) => notifier.requestConfirmation(a)],
    ['cancellation_notice', AppointmentStatus.Cancelled, (notifier: LoggingNotifier, a: Appointment) => notifier.requestCancellationNotice(a)],
  ] as const)('logs one %s request with the appointment it is about', async (kind, status, request) => {
    const logger = recordingInfoLogger();
    const notifier = new LoggingNotifier(logger);
    const appointment = storedAppointment({ status });

    await request(notifier, appointment);

    expect(logger.entries).toEqual([
      {
        message: expect.stringContaining(kind) as unknown,
        context: {
          notification: kind,
          appointmentId: appointment.id,
          tenantId: TENANT_A,
          doctorId: DOCTOR_1,
          patientId: PATIENT_1,
          scheduledAt: '2030-01-15T14:00:00.000Z',
        },
      },
    ]);
  });
});
