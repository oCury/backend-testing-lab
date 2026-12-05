import { describe, expect, it } from 'vitest';
import { Appointment } from '../../../src/domain/appointment.ts';
import { AppointmentStatus } from '../../../src/domain/appointment-status.ts';
import { SLOT_MINUTES } from '../../../src/domain/slot-grid.ts';
import {
  InvalidStateTransitionError,
  ScheduledAtNotAlignedError,
  ScheduledAtNotInFutureError,
} from '../../../src/domain/errors.ts';

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DOCTOR_ID = '11111111-1111-4111-8111-111111111111';
const PATIENT_ID = '22222222-2222-4222-8222-222222222222';
const APPOINTMENT_ID = '33333333-3333-4333-8333-333333333333';

const NOW = new Date('2030-01-15T13:00:00.000Z');

function newAppointmentInput(scheduledAt: Date) {
  return { id: APPOINTMENT_ID, tenantId: TENANT_ID, doctorId: DOCTOR_ID, patientId: PATIENT_ID, scheduledAt };
}

describe('Appointment.schedule', () => {
  it('BR1: creates a valid future appointment with status scheduled', () => {
    const appointment = Appointment.schedule(newAppointmentInput(new Date('2030-01-15T14:00:00.000Z')), NOW);

    expect(appointment.status).toBe(AppointmentStatus.Scheduled);
    expect(appointment.id).toBe(APPOINTMENT_ID);
    expect(appointment.tenantId).toBe(TENANT_ID);
    expect(appointment.doctorId).toBe(DOCTOR_ID);
    expect(appointment.patientId).toBe(PATIENT_ID);
    expect(appointment.scheduledAt.toISOString()).toBe('2030-01-15T14:00:00.000Z');
  });

  it('BR2: rejects a scheduled_at in the past', () => {
    const now = new Date('2030-01-15T14:00:00.000Z');
    const past = new Date('2030-01-15T13:45:00.000Z');

    expect(() => Appointment.schedule(newAppointmentInput(past), now)).toThrow(ScheduledAtNotInFutureError);
  });

  it('BR2: rejects a scheduled_at equal to the clock\'s now (strictly later is required)', () => {
    const now = new Date('2030-01-15T14:00:00.000Z');
    const exactlyNow = new Date('2030-01-15T14:00:00.000Z');

    expect(() => Appointment.schedule(newAppointmentInput(exactlyNow), now)).toThrow(ScheduledAtNotInFutureError);
  });

  it('slot grid: the grid is 15 minutes', () => {
    expect(SLOT_MINUTES).toBe(15);
  });

  it.each([
    ['minutes off the grid', '2030-01-15T14:07:00.000Z'],
    ['non-zero seconds', '2030-01-15T14:00:30.000Z'],
    ['non-zero milliseconds', '2030-01-15T14:00:00.001Z'],
  ])('slot grid: rejects a future scheduled_at with %s', (_case, iso) => {
    expect(() => Appointment.schedule(newAppointmentInput(new Date(iso)), NOW)).toThrow(ScheduledAtNotAlignedError);
  });

  it.each(['2030-01-15T14:15:00.000Z', '2030-01-15T14:30:00.000Z', '2030-01-15T14:45:00.000Z'])(
    'slot grid: accepts the aligned slot %s',
    (iso) => {
      expect(Appointment.schedule(newAppointmentInput(new Date(iso)), NOW).scheduledAt.toISOString()).toBe(iso);
    },
  );

  it('BR2: accepts the first valid future instant, the next slot boundary after now', () => {
    const now = new Date('2030-01-15T13:59:59.999Z');

    const appointment = Appointment.schedule(newAppointmentInput(new Date('2030-01-15T14:00:00.000Z')), now);

    expect(appointment.status).toBe(AppointmentStatus.Scheduled);
  });

  it('validation order: a past and misaligned scheduled_at reports the future rule first', () => {
    const now = new Date('2030-01-15T14:00:00.000Z');
    const pastAndMisaligned = new Date('2030-01-15T13:07:00.000Z');

    expect(() => Appointment.schedule(newAppointmentInput(pastAndMisaligned), now)).toThrow(
      ScheduledAtNotInFutureError,
    );
  });

  it('immutability: later changes to the input or output Date objects do not alter the appointment', () => {
    const input = newAppointmentInput(new Date('2030-01-15T14:00:00.000Z'));
    const appointment = Appointment.schedule(input, NOW);

    input.scheduledAt.setUTCHours(20);
    appointment.scheduledAt.setUTCHours(21);

    expect(appointment.scheduledAt.toISOString()).toBe('2030-01-15T14:00:00.000Z');
    expect(Object.isFrozen(appointment)).toBe(true);
  });
});

describe('Appointment.cancel', () => {
  const scheduled = () => Appointment.schedule(newAppointmentInput(new Date('2030-01-15T14:00:00.000Z')), NOW);

  it('BR5: cancelling a scheduled appointment returns a new cancelled appointment and leaves the original unchanged', () => {
    const original = scheduled();

    const result = original.cancel();

    expect(result.transitioned).toBe(true);
    expect(result.appointment.status).toBe(AppointmentStatus.Cancelled);
    expect(result.appointment.id).toBe(original.id);
    expect(result.appointment.scheduledAt.toISOString()).toBe('2030-01-15T14:00:00.000Z');
    expect(result.appointment).not.toBe(original);
    expect(original.status).toBe(AppointmentStatus.Scheduled);
  });

  it('BR5: cancelling an already cancelled appointment is idempotent and reports no transition', () => {
    const cancelled = scheduled().cancel().appointment;

    const repeated = cancelled.cancel();

    expect(repeated.transitioned).toBe(false);
    expect(repeated.appointment).toBe(cancelled);
    expect(repeated.appointment.status).toBe(AppointmentStatus.Cancelled);
  });

  it('BR5: cancelling a completed appointment is an invalid state transition', () => {
    const completed = Appointment.restore({
      ...newAppointmentInput(new Date('2030-01-15T14:00:00.000Z')),
      status: AppointmentStatus.Completed,
    });

    expect(() => completed.cancel()).toThrow(InvalidStateTransitionError);
    expect(completed.status).toBe(AppointmentStatus.Completed);
  });
});

describe('Appointment.restore', () => {
  it('rehydrates a stored appointment as-is, without re-applying the creation rules', () => {
    const pastUnaligned = new Date('2020-03-01T09:07:00.000Z');

    const restored = Appointment.restore({
      ...newAppointmentInput(pastUnaligned),
      status: AppointmentStatus.Completed,
    });

    expect(restored.status).toBe(AppointmentStatus.Completed);
    expect(restored.scheduledAt.toISOString()).toBe('2020-03-01T09:07:00.000Z');
    expect(restored.tenantId).toBe(TENANT_ID);
  });
});
