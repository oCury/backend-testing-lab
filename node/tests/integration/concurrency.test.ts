import { describe, expect, it } from 'vitest';
import { AppointmentService } from '../../src/application/appointment-service.ts';
import { AppointmentStatus } from '../../src/domain/appointment-status.ts';
import { SlotUnavailableError } from '../../src/domain/errors.ts';
import { PostgresAppointmentRepository } from '../../src/infrastructure/postgres-appointment-repository.ts';
import { FixedClock } from '../support/fixed-clock.ts';
import { DOCTOR_1, PATIENT_1, SLOT_14_00, storedAppointment, TENANT_A } from '../support/fixtures.ts';
import { RecordingLogger } from '../support/recording-logger.ts';
import { RecordingNotifier } from '../support/recording-notifier.ts';
import { useTestDatabase } from './support/postgres.ts';
import { beginSession, settle, type TransactionSession, waitUntilBlockedOnLock } from './support/transactions.ts';

const CONCURRENT_REQUESTS = 10;
const ONE_HOUR_MS = 60 * 60 * 1000;

describe('concurrency against PostgreSQL', () => {
  const database = useTestDatabase();
  const repositoryOn = (db: Pick<TransactionSession['client'], 'query'>) => new PostgresAppointmentRepository(db);

  function serviceWith(notifier: RecordingNotifier): AppointmentService {
    return new AppointmentService({
      repository: repositoryOn(database().pool),
      notifier,
      clock: new FixedClock(new Date(SLOT_14_00.getTime() - ONE_HOUR_MS)),
      logger: new RecordingLogger(),
    });
  }

  async function activeIdsInSlot(): Promise<string[]> {
    const { rows } = await database().pool.query<{ id: string }>(
      `SELECT id FROM appointments
       WHERE tenant_id = $1 AND doctor_id = $2 AND scheduled_at = $3 AND status = 'scheduled'`,
      [TENANT_A, DOCTOR_1, SLOT_14_00],
    );
    return rows.map((row) => row.id);
  }

  // Two transactions the test controls. A is released first: B may still be blocked behind A.
  async function withTwoSessions(run: (a: TransactionSession, b: TransactionSession) => Promise<void>): Promise<void> {
    const a = await beginSession(database().pool);
    const b = await beginSession(database().pool).catch(async (error: unknown) => {
      await a.release();
      throw error;
    });
    try {
      await run(a, b);
    } finally {
      await a.release();
      await b.release();
    }
  }

  describe('naive (testing-strategy §6.1): launches overlap, but does not force it', () => {
    it(`${String(CONCURRENT_REQUESTS)} concurrent creates for one slot: one succeeds, the rest get SlotUnavailableError, one active row, one confirmation`, async () => {
      const notifier = new RecordingNotifier();
      const service = serviceWith(notifier);
      const command = { tenantId: TENANT_A, doctorId: DOCTOR_1, patientId: PATIENT_1, scheduledAt: SLOT_14_00 };

      const results = await Promise.allSettled(Array.from({ length: CONCURRENT_REQUESTS }, () => service.create(command)));

      const created = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value.id] : []));
      const failures = results.flatMap((result) => (result.status === 'rejected' ? [result.reason as unknown] : []));
      expect(created).toHaveLength(1);
      expect(failures).toHaveLength(CONCURRENT_REQUESTS - 1);
      expect(failures.every((error) => error instanceof SlotUnavailableError)).toBe(true);
      expect(await activeIdsInSlot()).toEqual(created);
      expect(notifier.callsOf('confirmation').map((call) => call.appointmentId)).toEqual(created);
    });
  });

  describe('barrier-coordinated transactions (testing-strategy §6.2), real repository code on both sides', () => {
    it("A commits: B, blocked on A's uncommitted index entry, gets SlotUnavailableError and only A's row is active", async () => {
      const first = storedAppointment();
      const second = storedAppointment();

      await withTwoSessions(async (a, b) => {
        await repositoryOn(a.client).create(first);
        const outcomeB = settle(repositoryOn(b.client).create(second));
        await waitUntilBlockedOnLock(database().pool, b.pid);
        await a.client.query('COMMIT');

        const result = await outcomeB;
        expect(result.ok ? 'inserted' : result.error).toBeInstanceOf(SlotUnavailableError);
      });

      expect(await activeIdsInSlot()).toEqual([first.id]);
    });

    it("A rolls back: B, blocked on A's uncommitted index entry, proceeds and B's row is the active one", async () => {
      const first = storedAppointment();
      const second = storedAppointment();

      await withTwoSessions(async (a, b) => {
        await repositoryOn(a.client).create(first);
        const outcomeB = settle(repositoryOn(b.client).create(second));
        await waitUntilBlockedOnLock(database().pool, b.pid);
        await a.client.query('ROLLBACK');

        expect(await outcomeB).toEqual({ ok: true, value: undefined });
        await b.client.query('COMMIT');
      });

      expect(await activeIdsInSlot()).toEqual([second.id]);
    });

    it('A cancels and commits: B, blocked on the row lock, re-checks status and reports already_cancelled', async () => {
      const appointment = storedAppointment();
      await repositoryOn(database().pool).create(appointment);

      await withTwoSessions(async (a, b) => {
        expect((await repositoryOn(a.client).cancelIfScheduled(TENANT_A, appointment.id)).kind).toBe('cancelled');
        const outcomeB = settle(repositoryOn(b.client).cancelIfScheduled(TENANT_A, appointment.id));
        await waitUntilBlockedOnLock(database().pool, b.pid);
        await a.client.query('COMMIT');

        const result = await outcomeB;
        expect(result.ok && result.value.kind).toBe('already_cancelled');
      });
    });
  });

  describe('cancellation notice under concurrent cancels (BR5, ADR-0004)', () => {
    it(`${String(CONCURRENT_REQUESTS)} concurrent cancels of one appointment: all succeed, exactly one cancellation notice`, async () => {
      const appointment = storedAppointment();
      await repositoryOn(database().pool).create(appointment);
      const notifier = new RecordingNotifier();
      const service = serviceWith(notifier);

      const results = await Promise.all(
        Array.from({ length: CONCURRENT_REQUESTS }, () => service.cancel(TENANT_A, appointment.id)),
      );

      expect(results.every((result) => result.status === AppointmentStatus.Cancelled)).toBe(true);
      expect(notifier.callsOf('cancellation_notice').map((call) => call.appointmentId)).toEqual([appointment.id]);
    });
  });
});
