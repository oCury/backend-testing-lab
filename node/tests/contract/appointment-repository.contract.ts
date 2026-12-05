import { describe, expect, it } from 'vitest';
import type { AppointmentRepository } from '../../src/application/ports.ts';
import { SlotUnavailableError } from '../../src/domain/errors.ts';
import { AppointmentStatus } from '../../src/domain/appointment-status.ts';
import { DOCTOR_1, DOCTOR_2, storedAppointment, TENANT_A, TENANT_B, view } from '../support/fixtures.ts';

// One suite, many implementations (docs/testing-strategy.md §4): run against the in-memory fake in the
// unit project and against PostgreSQL in the integration project. If they disagree, the fake is lying.
export function appointmentRepositoryContract(name: string, makeRepository: () => Promise<AppointmentRepository>): void {
  describe(`AppointmentRepository contract: ${name}`, () => {
    describe('create and findById', () => {
      it('returns a created appointment by id, field for field, to the millisecond', async () => {
        const repository = await makeRepository();
        const appointment = storedAppointment();

        await repository.create(appointment);

        const found = await repository.findById(TENANT_A, appointment.id);
        expect(found && view(found)).toEqual(view(appointment));
      });

      it('returns null for an unknown id', async () => {
        const repository = await makeRepository();

        expect(await repository.findById(TENANT_A, crypto.randomUUID())).toBeNull();
      });

      it("returns null for another tenant's appointment", async () => {
        const repository = await makeRepository();
        const appointment = storedAppointment({ tenantId: TENANT_A });
        await repository.create(appointment);

        expect(await repository.findById(TENANT_B, appointment.id)).toBeNull();
      });
    });

    describe('unique active slot (tenant, doctor, scheduledAt)', () => {
      it('rejects a second active appointment for the same tenant, doctor and slot with SlotUnavailableError', async () => {
        const repository = await makeRepository();
        await repository.create(storedAppointment());

        await expect(repository.create(storedAppointment())).rejects.toBeInstanceOf(SlotUnavailableError);
      });

      it('allows the same doctor and slot for a different tenant', async () => {
        const repository = await makeRepository();
        await repository.create(storedAppointment({ tenantId: TENANT_A }));

        await expect(repository.create(storedAppointment({ tenantId: TENANT_B }))).resolves.toBeUndefined();
      });

      it('allows the same slot for a different doctor in the same tenant', async () => {
        const repository = await makeRepository();
        await repository.create(storedAppointment());

        await expect(repository.create(storedAppointment({ doctorId: DOCTOR_2 }))).resolves.toBeUndefined();
      });

      it('rejects a duplicate id in a free slot with an error that is NOT SlotUnavailableError', async () => {
        const repository = await makeRepository();
        const first = storedAppointment();
        await repository.create(first);

        const error: unknown = await repository
          .create(storedAppointment({ id: first.id, scheduledAt: new Date('2030-01-15T15:00:00.000Z') }))
          .then(() => null, (rejection: unknown) => rejection);

        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(SlotUnavailableError);
      });
    });

    describe('listScheduledForDoctor', () => {
      it("returns only the tenant's scheduled appointments for that doctor, ordered by scheduledAt ascending", async () => {
        const repository = await makeRepository();
        const at = (iso: string) => new Date(`2030-01-15T${iso}:00.000Z`);
        const late = storedAppointment({ scheduledAt: at('16:00') });
        const early = storedAppointment({ scheduledAt: at('09:00') });
        const middle = storedAppointment({ scheduledAt: at('11:30') });
        const noise = [
          storedAppointment({ scheduledAt: at('10:00'), status: AppointmentStatus.Cancelled }),
          storedAppointment({ scheduledAt: at('10:15'), status: AppointmentStatus.Completed }),
          storedAppointment({ scheduledAt: at('10:30'), doctorId: DOCTOR_2 }),
          storedAppointment({ scheduledAt: at('10:45'), tenantId: TENANT_B }),
        ];
        for (const appointment of [late, ...noise, early, middle]) {
          await repository.create(appointment);
        }

        const listed = await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1);

        expect(listed.map((appointment) => appointment.id)).toEqual([early.id, middle.id, late.id]);
      });

      it('returns an empty list for a doctor with no appointments', async () => {
        const repository = await makeRepository();

        expect(await repository.listScheduledForDoctor(TENANT_A, DOCTOR_2)).toEqual([]);
      });
    });

    describe('cancelIfScheduled (atomic compare-and-set)', () => {
      it('cancels a scheduled appointment and reports kind "cancelled"', async () => {
        const repository = await makeRepository();
        const appointment = storedAppointment();
        await repository.create(appointment);

        const outcome = await repository.cancelIfScheduled(TENANT_A, appointment.id);

        expect(outcome.kind).toBe('cancelled');
        expect(outcome.kind !== 'not_found' && outcome.appointment.status).toBe(AppointmentStatus.Cancelled);
        expect((await repository.findById(TENANT_A, appointment.id))?.status).toBe(AppointmentStatus.Cancelled);
      });

      it('reports "already_cancelled" on a repeated cancel', async () => {
        const repository = await makeRepository();
        const appointment = storedAppointment();
        await repository.create(appointment);
        await repository.cancelIfScheduled(TENANT_A, appointment.id);

        const outcome = await repository.cancelIfScheduled(TENANT_A, appointment.id);

        expect(outcome.kind).toBe('already_cancelled');
      });

      it('reports "not_cancellable" for a completed appointment and leaves it unchanged', async () => {
        const repository = await makeRepository();
        const appointment = storedAppointment({ status: AppointmentStatus.Completed });
        await repository.create(appointment);

        const outcome = await repository.cancelIfScheduled(TENANT_A, appointment.id);

        expect(outcome.kind).toBe('not_cancellable');
        expect((await repository.findById(TENANT_A, appointment.id))?.status).toBe(AppointmentStatus.Completed);
      });

      it('reports "not_found" for an unknown id', async () => {
        const repository = await makeRepository();

        expect(await repository.cancelIfScheduled(TENANT_A, crypto.randomUUID())).toEqual({ kind: 'not_found' });
      });

      it("reports \"not_found\" for another tenant's appointment and leaves it scheduled", async () => {
        const repository = await makeRepository();
        const appointment = storedAppointment({ tenantId: TENANT_A });
        await repository.create(appointment);

        const outcome = await repository.cancelIfScheduled(TENANT_B, appointment.id);

        expect(outcome).toEqual({ kind: 'not_found' });
        const unchanged = await repository.findById(TENANT_A, appointment.id);
        expect(unchanged && view(unchanged)).toEqual(view(appointment));
      });

      it('releases the slot: the same slot can be booked again with a new id, and both rows remain', async () => {
        const repository = await makeRepository();
        const original = storedAppointment();
        await repository.create(original);
        await repository.cancelIfScheduled(TENANT_A, original.id);

        const rebooked = storedAppointment();
        await repository.create(rebooked);

        expect((await repository.findById(TENANT_A, original.id))?.status).toBe(AppointmentStatus.Cancelled);
        expect((await repository.findById(TENANT_A, rebooked.id))?.status).toBe(AppointmentStatus.Scheduled);
        const listed = await repository.listScheduledForDoctor(TENANT_A, DOCTOR_1);
        expect(listed.map((appointment) => appointment.id)).toEqual([rebooked.id]);
      });

      it('never counts a cancelled row as occupying a slot, even when inserted next to an active one', async () => {
        const repository = await makeRepository();
        await repository.create(storedAppointment());

        await expect(
          repository.create(storedAppointment({ status: AppointmentStatus.Cancelled })),
        ).resolves.toBeUndefined();
      });
    });
  });
}
