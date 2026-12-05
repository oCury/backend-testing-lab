import { describe, expect, it } from 'vitest';
import { AppointmentService } from '../../../src/application/appointment-service.ts';
import type { AppointmentRepository } from '../../../src/application/ports.ts';
import { AppointmentStatus } from '../../../src/domain/appointment-status.ts';
import {
  AppointmentNotFoundError,
  InvalidStateTransitionError,
  ScheduledAtNotInFutureError,
  SlotUnavailableError,
} from '../../../src/domain/errors.ts';
import { FixedClock } from '../../support/fixed-clock.ts';
import { DOCTOR_1, PATIENT_1, SLOT_14_00, storedAppointment, TENANT_A, TENANT_B, view } from '../../support/fixtures.ts';
import { InMemoryAppointmentRepository } from '../../support/in-memory-appointment-repository.ts';
import { RecordingLogger } from '../../support/recording-logger.ts';
import { RecordingNotifier } from '../../support/recording-notifier.ts';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ONE_HOUR_BEFORE_SLOT = new Date('2030-01-15T13:00:00.000Z');

interface Harness {
  readonly repository?: AppointmentRepository;
  readonly notifier?: RecordingNotifier;
  readonly now?: Date;
}

function buildService(harness: Harness = {}) {
  const repository = harness.repository ?? new InMemoryAppointmentRepository();
  const notifier = harness.notifier ?? new RecordingNotifier();
  const logger = new RecordingLogger();
  const clock = new FixedClock(harness.now ?? ONE_HOUR_BEFORE_SLOT);
  const service = new AppointmentService({ repository, notifier, clock, logger });
  return { service, repository, notifier, logger };
}

// Notifier whose every call records what the repository held for that appointment AT CALL TIME.
function notifierObserving(repository: AppointmentRepository, failWith?: Error) {
  const observe = async (appointment: { id: string; tenantId: string }) =>
    (await repository.findById(appointment.tenantId, appointment.id))?.status ?? 'absent';
  return new RecordingNotifier(failWith ? { observe, failWith } : { observe });
}

// Stub: a repository whose insert always fails with the given error (forces the failure branch).
function repositoryRejectingCreate(error: Error): AppointmentRepository {
  const delegate = new InMemoryAppointmentRepository();
  return {
    create: () => Promise.reject(error),
    findById: (tenantId, id) => delegate.findById(tenantId, id),
    listScheduledForDoctor: (tenantId, doctorId) => delegate.listScheduledForDoctor(tenantId, doctorId),
    cancelIfScheduled: (tenantId, id) => delegate.cancelIfScheduled(tenantId, id),
  };
}

const bookSlot = (scheduledAt: Date = SLOT_14_00) => ({
  tenantId: TENANT_A,
  doctorId: DOCTOR_1,
  patientId: PATIENT_1,
  scheduledAt,
});

describe('AppointmentService.create', () => {
  it('BR1: persists a valid future appointment and returns it as scheduled with a server-generated UUID', async () => {
    const { service, repository } = buildService();

    const created = await service.create(bookSlot());

    expect(created.status).toBe(AppointmentStatus.Scheduled);
    expect(created.id).toMatch(UUID_V4);
    expect(created.scheduledAt.toISOString()).toBe('2030-01-15T14:00:00.000Z');
    expect((await repository.findById(TENANT_A, created.id))?.status).toBe(AppointmentStatus.Scheduled);
  });

  it('BR2: judges "future" by the injected clock, not the wall clock, and persists nothing on rejection', async () => {
    const { service, repository, notifier } = buildService({ now: SLOT_14_00 });

    await expect(service.create(bookSlot(SLOT_14_00))).rejects.toBeInstanceOf(ScheduledAtNotInFutureError);

    expect(await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1)).toEqual([]);
    expect(notifier.calls).toHaveLength(0);
  });

  it('requests exactly one confirmation, and only after the appointment is persisted (checked inside the mock)', async () => {
    const repository = new InMemoryAppointmentRepository();
    const notifier = notifierObserving(repository);
    const { service } = buildService({ repository, notifier });

    const created = await service.create(bookSlot());

    expect(notifier.calls).toEqual([
      { kind: 'confirmation', appointmentId: created.id, observedAtCallTime: AppointmentStatus.Scheduled },
    ]);
  });

  it('BR8: requests no confirmation when the repository rejects the insert, and propagates the error', async () => {
    const { service, notifier } = buildService({ repository: repositoryRejectingCreate(new SlotUnavailableError()) });

    await expect(service.create(bookSlot())).rejects.toBeInstanceOf(SlotUnavailableError);

    expect(notifier.calls).toHaveLength(0);
  });

  it('BR9: still returns the created appointment when the confirmation fails, and logs the failure with context', async () => {
    const repository = new InMemoryAppointmentRepository();
    const notifierFailure = new Error('email provider unavailable');
    const { service, logger, notifier } = buildService({
      repository,
      notifier: notifierObserving(repository, notifierFailure),
    });

    const created = await service.create(bookSlot());

    expect(created.status).toBe(AppointmentStatus.Scheduled);
    expect((await repository.findById(TENANT_A, created.id))?.status).toBe(AppointmentStatus.Scheduled);
    expect(notifier.callsOf('confirmation')).toHaveLength(1);
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.context).toMatchObject({
      appointmentId: created.id,
      tenantId: TENANT_A,
      error: notifierFailure,
    });
  });
});

describe('AppointmentService.getById', () => {
  it("returns the caller tenant's appointment in any status", async () => {
    const repository = new InMemoryAppointmentRepository();
    const stored = storedAppointment({ status: AppointmentStatus.Completed });
    await repository.create(stored);
    const { service } = buildService({ repository });

    const found = await service.getById(TENANT_A, stored.id);

    expect(view(found)).toEqual(view(stored));
  });

  it.each([
    ['an unknown id', TENANT_A, () => crypto.randomUUID()],
    ["another tenant's appointment", TENANT_B, (storedId: string) => storedId],
  ])('BR7: throws AppointmentNotFoundError for %s (indistinguishable cases)', async (_case, callerTenant, pickId) => {
    const repository = new InMemoryAppointmentRepository();
    const stored = storedAppointment({ tenantId: TENANT_A });
    await repository.create(stored);
    const { service } = buildService({ repository });

    await expect(service.getById(callerTenant, pickId(stored.id))).rejects.toBeInstanceOf(AppointmentNotFoundError);
  });
});

describe('AppointmentService.listScheduledForDoctor', () => {
  it("returns the tenant's scheduled appointments for the doctor in chronological order", async () => {
    const repository = new InMemoryAppointmentRepository();
    await repository.create(
      storedAppointment({ scheduledAt: new Date('2030-01-15T15:00:00.000Z'), status: AppointmentStatus.Cancelled }),
    );
    const { service } = buildService({ repository });
    const later = await service.create(bookSlot(new Date('2030-01-15T16:00:00.000Z')));
    const earlier = await service.create(bookSlot(new Date('2030-01-15T14:00:00.000Z')));

    const listed = await service.listScheduledForDoctor(TENANT_A, DOCTOR_1);

    expect(listed.map((appointment) => appointment.id)).toEqual([earlier.id, later.id]);
  });
});

describe('AppointmentService.cancel', () => {
  async function serviceWithScheduledAppointment(failWith?: Error) {
    const repository = new InMemoryAppointmentRepository();
    const notifier = notifierObserving(repository, failWith);
    const built = buildService({ repository, notifier });
    const scheduled = storedAppointment();
    await repository.create(scheduled);
    return { ...built, scheduled };
  }

  it('BR5: cancels a scheduled appointment and requests exactly one cancellation notice, after persistence', async () => {
    const { service, notifier, scheduled } = await serviceWithScheduledAppointment();

    const cancelled = await service.cancel(TENANT_A, scheduled.id);

    expect(cancelled.status).toBe(AppointmentStatus.Cancelled);
    expect(notifier.calls).toEqual([
      { kind: 'cancellation_notice', appointmentId: scheduled.id, observedAtCallTime: AppointmentStatus.Cancelled },
    ]);
  });

  it('BR5: a repeated cancel succeeds idempotently and requests no second notice', async () => {
    const { service, notifier, scheduled } = await serviceWithScheduledAppointment();
    await service.cancel(TENANT_A, scheduled.id);

    const repeated = await service.cancel(TENANT_A, scheduled.id);

    expect(repeated.status).toBe(AppointmentStatus.Cancelled);
    expect(notifier.callsOf('cancellation_notice')).toHaveLength(1);
  });

  it('BR5: cancelling a completed appointment fails with InvalidStateTransitionError and requests no notice', async () => {
    const repository = new InMemoryAppointmentRepository();
    const completed = storedAppointment({ status: AppointmentStatus.Completed });
    await repository.create(completed);
    const { service, notifier } = buildService({ repository });

    await expect(service.cancel(TENANT_A, completed.id)).rejects.toBeInstanceOf(InvalidStateTransitionError);

    expect(notifier.calls).toHaveLength(0);
    expect((await repository.findById(TENANT_A, completed.id))?.status).toBe(AppointmentStatus.Completed);
  });

  it.each([
    ['an unknown id', TENANT_A, () => crypto.randomUUID()],
    ["another tenant's appointment", TENANT_B, (storedId: string) => storedId],
  ])('BR7: cancelling %s throws AppointmentNotFoundError, requests no notice, changes nothing', async (_case, callerTenant, pickId) => {
    const { service, notifier, repository, scheduled } = await serviceWithScheduledAppointment();

    await expect(service.cancel(callerTenant, pickId(scheduled.id))).rejects.toBeInstanceOf(AppointmentNotFoundError);

    expect(notifier.calls).toHaveLength(0);
    expect((await repository.findById(TENANT_A, scheduled.id))?.status).toBe(AppointmentStatus.Scheduled);
  });

  it('the cancellation notice is best-effort: a notifier failure still returns the cancelled appointment and is logged', async () => {
    const notifierFailure = new Error('email provider unavailable');
    const { service, repository, logger, scheduled } = await serviceWithScheduledAppointment(notifierFailure);

    const cancelled = await service.cancel(TENANT_A, scheduled.id);

    expect(cancelled.status).toBe(AppointmentStatus.Cancelled);
    expect((await repository.findById(TENANT_A, scheduled.id))?.status).toBe(AppointmentStatus.Cancelled);
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.context).toMatchObject({
      appointmentId: scheduled.id,
      tenantId: TENANT_A,
      error: notifierFailure,
    });
  });
});
