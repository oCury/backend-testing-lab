import { DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, SLOT_14_00, TENANT_A } from '../support/fixtures.ts';
import { runDbmate, useTestDatabase } from './support/postgres.ts';

const LOCAL_POSTGRES_PORT = 5432;
const INSERT_SQL = `INSERT INTO appointments (id, tenant_id, doctor_id, patient_id, scheduled_at, status)
                    VALUES ($1, $2, $3, $4, $5, $6)`;

describe('schema applied from db/migrations by dbmate (PostgreSQL 16, Testcontainers)', () => {
  const database = useTestDatabase();

  const insertRaw = (status: string, id: string = crypto.randomUUID()) =>
    database().pool.query(INSERT_SQL, [id, TENANT_A, DOCTOR_1, PATIENT_1, SLOT_14_00, status]);

  const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
    promise.then(() => null, (error: unknown) => error);

  it('runs on a dynamic host port, never the local PostgreSQL port 5432', () => {
    expect(database().hostPort).not.toBe(LOCAL_POSTGRES_PORT);
    expect(new URL(database().connectionUri).port).toBe(String(database().hostPort));
  });

  it('records the applied migration version in schema_migrations', async () => {
    const { rows } = await database().pool.query<{ version: string }>('SELECT version FROM schema_migrations');

    expect(rows).toHaveLength(1);
  });

  it("creates unique_active_appointment as a partial unique index on (tenant_id, doctor_id, scheduled_at) WHERE status = 'scheduled'", async () => {
    const { rows } = await database().pool.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE tablename = 'appointments' AND indexname = 'unique_active_appointment'",
    );

    expect(rows[0]?.indexdef).toBe(
      'CREATE UNIQUE INDEX unique_active_appointment ON public.appointments USING btree (tenant_id, doctor_id, scheduled_at) ' +
        "WHERE ((status)::text = 'scheduled'::text)",
    );
  });

  it('raises 23505 on constraint unique_active_appointment for a second active row in the same slot', async () => {
    await insertRaw('scheduled');

    const error = await rejectionOf(insertRaw('scheduled'));

    expect(error).toBeInstanceOf(DatabaseError);
    expect(error).toMatchObject({ code: '23505', constraint: 'unique_active_appointment' });
  });

  it('raises 23514 (CHECK) for a status outside scheduled, cancelled and completed', async () => {
    const error = await rejectionOf(insertRaw('pending'));

    expect(error).toMatchObject({ code: '23514' });
  });

  it('rolls back with the down migration and re-applies cleanly with migrate', async () => {
    const tableExists = async () => {
      const { rows } = await database().pool.query<{ exists: boolean }>(
        "SELECT to_regclass('public.appointments') IS NOT NULL AS exists",
      );
      return rows[0]?.exists;
    };

    await runDbmate(database().connectionUri, 'rollback');
    const afterRollback = await tableExists();
    await runDbmate(database().connectionUri, 'migrate');

    expect(afterRollback).toBe(false);
    expect(await tableExists()).toBe(true);
  });
});
