import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { SlotUnavailableError } from '../../src/domain/errors.ts';
import { PostgresAppointmentRepository } from '../../src/infrastructure/postgres-appointment-repository.ts';
import { appointmentRepositoryContract } from '../contract/appointment-repository.contract.ts';
import { DOCTOR_1, storedAppointment, TENANT_A, view } from '../support/fixtures.ts';
import { useTestDatabase } from './support/postgres.ts';

// The same contract the in-memory fake passes, now against PostgreSQL 16 with the real migrations.
// useTestDatabase() truncates the table before every test.
const database = useTestDatabase();

appointmentRepositoryContract('postgres', () => Promise.resolve(new PostgresAppointmentRepository(database().pool)));

// Behaviors that only exist in PostgreSQL (docs/testing-strategy.md §4): SQLSTATE, constraint names,
// TIMESTAMPTZ round-trip, query plans. They stay out of the shared contract.
describe('PostgresAppointmentRepository: PostgreSQL-only behavior', () => {
  const repository = () => new PostgresAppointmentRepository(database().pool);

  const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
    promise.then(() => null, (error: unknown) => error);

  async function withClient<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await database().pool.connect();
    try {
      return await run(client);
    } finally {
      client.release(true); // discard: session settings must not leak into the pool
    }
  }

  it('round-trips a TIMESTAMPTZ with a non-zero millisecond component exactly', async () => {
    const appointment = storedAppointment({ scheduledAt: new Date('2030-01-15T14:00:00.123Z') });
    await repository().create(appointment);

    const found = await repository().findById(TENANT_A, appointment.id);

    expect(found?.scheduledAt.toISOString()).toBe('2030-01-15T14:00:00.123Z');
  });

  it('returns the same instant whatever the session time zone is', async () => {
    const appointment = storedAppointment();
    await repository().create(appointment);

    const found = await withClient(async (client) => {
      await client.query("SET TIME ZONE 'America/Sao_Paulo'");
      return new PostgresAppointmentRepository(client).findById(TENANT_A, appointment.id);
    });

    expect(found && view(found)).toEqual(view(appointment));
  });

  it('maps 23505 on unique_active_appointment to SlotUnavailableError', async () => {
    await repository().create(storedAppointment());

    await expect(repository().create(storedAppointment())).rejects.toBeInstanceOf(SlotUnavailableError);
  });

  it('lets a duplicate PRIMARY KEY (23505 on appointments_pkey) propagate unchanged, not as a slot conflict', async () => {
    const first = storedAppointment();
    await repository().create(first);

    const error = await rejectionOf(
      repository().create(storedAppointment({ id: first.id, scheduledAt: new Date('2030-01-15T15:00:00.000Z') })),
    );

    expect(error).not.toBeInstanceOf(SlotUnavailableError);
    expect(error).toMatchObject({ code: '23505', constraint: 'appointments_pkey' });
  });

  it('orders the doctor schedule by ORDER BY, not by whatever plan the database picks', async () => {
    const at = (time: string) => new Date(`2030-01-15T${time}:00.000Z`);
    const inserted = ['16:00', '09:00', '11:30'].map((time) => storedAppointment({ scheduledAt: at(time) }));
    for (const appointment of inserted) {
      await repository().create(appointment);
    }

    const listed = await withClient(async (client) => {
      // Without the partial index the rows come back in heap (insertion) order unless the query sorts.
      await client.query('SET enable_indexscan = off; SET enable_bitmapscan = off; SET enable_indexonlyscan = off');
      return new PostgresAppointmentRepository(client).listScheduledForDoctor(TENANT_A, DOCTOR_1);
    });

    expect(listed.map((appointment) => appointment.scheduledAt.toISOString())).toEqual([
      '2030-01-15T09:00:00.000Z',
      '2030-01-15T11:30:00.000Z',
      '2030-01-15T16:00:00.000Z',
    ]);
  });
});
