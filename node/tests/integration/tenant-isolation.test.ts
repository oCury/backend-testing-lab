import { describe, expect, it } from 'vitest';
import { AppointmentService } from '../../src/application/appointment-service.ts';
import { AppointmentNotFoundError } from '../../src/domain/errors.ts';
import { PostgresAppointmentRepository } from '../../src/infrastructure/postgres-appointment-repository.ts';
import { FixedClock } from '../support/fixed-clock.ts';
import { DOCTOR_1, SLOT_14_00, storedAppointment, TENANT_A, TENANT_B } from '../support/fixtures.ts';
import { RecordingLogger } from '../support/recording-logger.ts';
import { RecordingNotifier } from '../support/recording-notifier.ts';
import { useTestDatabase } from './support/postgres.ts';

const ONE_HOUR_MS = 60 * 60 * 1000;

// BR7 / ADR-0003: tenant B can neither see, list nor cancel tenant A's appointment, and every attempt
// leaves tenant A's row byte-identical (compared as the row's JSON text straight from PostgreSQL).
describe('tenant isolation against PostgreSQL (BR7)', () => {
  const database = useTestDatabase();
  const repository = () => new PostgresAppointmentRepository(database().pool);

  async function rawRow(id: string): Promise<string | undefined> {
    const { rows } = await database().pool.query<{ row: string }>(
      'SELECT row_to_json(a)::text AS row FROM appointments a WHERE id = $1',
      [id],
    );
    return rows[0]?.row;
  }

  async function seedTenantA() {
    const appointment = storedAppointment({ tenantId: TENANT_A });
    await repository().create(appointment);
    return { appointment, before: await rawRow(appointment.id) };
  }

  function serviceWith(notifier: RecordingNotifier): AppointmentService {
    const clock = new FixedClock(new Date(SLOT_14_00.getTime() - ONE_HOUR_MS));
    return new AppointmentService({ repository: repository(), notifier, clock, logger: new RecordingLogger() });
  }

  it("tenant B reading tenant A's id gets null, and A's row is unchanged", async () => {
    const { appointment, before } = await seedTenantA();

    expect(await repository().findById(TENANT_B, appointment.id)).toBeNull();
    expect(await rawRow(appointment.id)).toBe(before);
  });

  it("tenant B listing the same doctor gets an empty list, and A's row is unchanged", async () => {
    const { appointment, before } = await seedTenantA();

    expect(await repository().listScheduledForDoctor(TENANT_B, DOCTOR_1)).toEqual([]);
    expect(await rawRow(appointment.id)).toBe(before);
  });

  it("tenant B cancelling tenant A's id gets not_found, and A's row stays scheduled and unchanged", async () => {
    const { appointment, before } = await seedTenantA();

    expect(await repository().cancelIfScheduled(TENANT_B, appointment.id)).toEqual({ kind: 'not_found' });
    expect(await rawRow(appointment.id)).toBe(before);
  });

  it("through the service, tenant B gets AppointmentNotFoundError for get and cancel, no notice is sent, and A's row is unchanged", async () => {
    const { appointment, before } = await seedTenantA();
    const notifier = new RecordingNotifier();
    const service = serviceWith(notifier);

    await expect(service.getById(TENANT_B, appointment.id)).rejects.toBeInstanceOf(AppointmentNotFoundError);
    await expect(service.cancel(TENANT_B, appointment.id)).rejects.toBeInstanceOf(AppointmentNotFoundError);

    expect(notifier.calls).toEqual([]);
    expect(await rawRow(appointment.id)).toBe(before);
  });
});
