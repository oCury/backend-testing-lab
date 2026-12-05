import type pg from 'pg';
import { DOCTOR_1, PATIENT_1, TENANT_A } from './fixtures.ts';

// Appointments only become `completed` outside the API, so that fixture is inserted with SQL.
export async function insertCompleted(pool: pg.Pool, id: string, tenantId = TENANT_A): Promise<void> {
  await pool.query(
    "INSERT INTO appointments (id, tenant_id, doctor_id, patient_id, scheduled_at, status) VALUES ($1, $2, $3, $4, '2030-01-15T10:00:00Z', 'completed')",
    [id, tenantId, DOCTOR_1, PATIENT_1],
  );
}

// Every row as PostgreSQL renders it, ordered by id: the byte-level "nothing changed" check.
export async function rowsAsJson(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ row: string }>('SELECT row_to_json(a)::text AS row FROM appointments a ORDER BY id');
  return rows.map((r) => r.row);
}

export async function rowsOfTenant(pool: pg.Pool, tenantId: string): Promise<{ id: string; status: string }[]> {
  const { rows } = await pool.query<{ id: string; status: string }>(
    'SELECT id::text, status FROM appointments WHERE tenant_id = $1 ORDER BY scheduled_at, status DESC',
    [tenantId],
  );
  return rows;
}
