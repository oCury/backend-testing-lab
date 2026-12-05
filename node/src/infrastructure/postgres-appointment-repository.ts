import pg from 'pg';
import type { AppointmentRepository, CancelOutcome } from '../application/ports.ts';
import type { Appointment } from '../domain/appointment.ts';
import { AppointmentStatus } from '../domain/appointment-status.ts';
import { SlotUnavailableError } from '../domain/errors.ts';
import type { AppointmentId, DoctorId, TenantId } from '../domain/ids.ts';
import { APPOINTMENT_COLUMNS, type AppointmentRow, toAppointment } from './appointment-row.ts';

// The one call the repository makes: a parameterized query. A pg.Pool, a checked-out pg.PoolClient
// inside a transaction the caller controls (the barrier-coordinated concurrency test), and the
// composition root's reusingPoolQueries(pool) (postgres-pool.ts) all satisfy it.
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values: unknown[]): Promise<pg.QueryResult<R>>;
}

const UNIQUE_VIOLATION = '23505';
const UNIQUE_ACTIVE_APPOINTMENT = 'unique_active_appointment';

const INSERT_SQL = `INSERT INTO appointments (${APPOINTMENT_COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6)`;
// Every read is tenant-scoped in SQL (ADR-0003): another tenant's id is indistinguishable from an unknown one.
const FIND_BY_ID_SQL = `SELECT ${APPOINTMENT_COLUMNS} FROM appointments WHERE id = $1 AND tenant_id = $2`;
// Same predicate and column order as unique_active_appointment, so the partial index serves the read sorted.
const LIST_SCHEDULED_SQL = `SELECT ${APPOINTMENT_COLUMNS} FROM appointments
  WHERE tenant_id = $1 AND doctor_id = $2 AND status = 'scheduled'
  ORDER BY scheduled_at ASC`;
// Compare-and-set (ADR-0004): only a row that is still 'scheduled' transitions; concurrent cancels of
// the same row serialize on its row lock and exactly one of them gets the RETURNING row.
const CANCEL_IF_SCHEDULED_SQL = `UPDATE appointments SET status = 'cancelled'
  WHERE id = $1 AND tenant_id = $2 AND status = 'scheduled'
  RETURNING ${APPOINTMENT_COLUMNS}`;

export class PostgresAppointmentRepository implements AppointmentRepository {
  readonly #db: Queryable;

  constructor(db: Queryable) {
    this.#db = db;
  }

  async create(appointment: Appointment): Promise<void> {
    try {
      await this.#db.query(INSERT_SQL, [
        appointment.id,
        appointment.tenantId,
        appointment.doctorId,
        appointment.patientId,
        appointment.scheduledAt,
        appointment.status,
      ]);
    } catch (error) {
      throw isActiveSlotConflict(error) ? new SlotUnavailableError() : error;
    }
  }

  async findById(tenantId: TenantId, id: AppointmentId): Promise<Appointment | null> {
    const { rows } = await this.#db.query<AppointmentRow>(FIND_BY_ID_SQL, [id, tenantId]);
    const row = rows[0];
    return row ? toAppointment(row) : null;
  }

  async listScheduledForDoctor(tenantId: TenantId, doctorId: DoctorId): Promise<Appointment[]> {
    const { rows } = await this.#db.query<AppointmentRow>(LIST_SCHEDULED_SQL, [tenantId, doctorId]);
    return rows.map(toAppointment);
  }

  async cancelIfScheduled(tenantId: TenantId, id: AppointmentId): Promise<CancelOutcome> {
    const { rows } = await this.#db.query<AppointmentRow>(CANCEL_IF_SCHEDULED_SQL, [id, tenantId]);
    const cancelled = rows[0];
    if (cancelled) {
      return { kind: 'cancelled', appointment: toAppointment(cancelled) };
    }
    // No transition: explain why with a tenant-scoped read.
    const current = await this.findById(tenantId, id);
    return current ? outcomeWithoutTransition(current) : { kind: 'not_found' };
  }
}

function outcomeWithoutTransition(current: Appointment): CancelOutcome {
  switch (current.status) {
    case AppointmentStatus.Cancelled:
      return { kind: 'already_cancelled', appointment: current };
    case AppointmentStatus.Completed:
      return { kind: 'not_cancellable', appointment: current };
    case AppointmentStatus.Scheduled:
      // Unreachable while statuses only move forward: the UPDATE would have matched this row.
      throw new Error(`appointment ${current.id} is scheduled but the cancel update matched no row`);
  }
}

// ONLY the partial unique index means "slot taken" (ADR-0002/0010). Any other 23505 (e.g. a duplicate
// primary key) is an unexpected failure and must surface as such, not as a 409.
function isActiveSlotConflict(error: unknown): boolean {
  return (
    error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION && error.constraint === UNIQUE_ACTIVE_APPOINTMENT
  );
}
