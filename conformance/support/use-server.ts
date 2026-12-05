import pg from 'pg';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import { booking, DOCTOR_2, testModeEnvironment, TOKEN_B } from './fixtures.ts';
import { call, dataOf } from './http.ts';
import { hasMessage, listeningPort, type ServerProcess, spawnServer } from './server-process.ts';

export interface ServerContext {
  readonly baseUrl: string;
  readonly server: ServerProcess;
  // The suite's own connection: fixtures the API cannot create (completed rows) and row-level checks.
  readonly pool: pg.Pool;
}

export type NotificationKind = 'confirmation' | 'cancellation_notice';

// The email stand-in's log message (behavioral-contract §1.1); both servers print it with appointmentId.
export function notificationMessage(kind: NotificationKind): string {
  return `${kind} requested (email stand-in: logged, not sent)`;
}

// Per file: one server process in test mode on an ephemeral port; TRUNCATE before each test; SIGTERM
// and the pool closed after the file.
export function useServer(): () => ServerContext {
  let context: ServerContext | undefined;
  beforeAll(async () => {
    const databaseUrl = inject('databaseUrl');
    const server = spawnServer(inject('serverCommand'), testModeEnvironment(databaseUrl));
    const pool = new pg.Pool({ connectionString: databaseUrl });
    try {
      const listening = await server.waitForLog(hasMessage('server listening'), '"server listening"');
      context = { baseUrl: `http://127.0.0.1:${String(listeningPort(listening))}`, server, pool };
    } catch (error) {
      server.child.kill('SIGKILL');
      await pool.end();
      throw error;
    }
  });
  beforeEach(async () => {
    await current().pool.query('TRUNCATE appointments');
  });
  afterAll(async () => {
    if (!context) {
      return;
    }
    context.server.child.kill('SIGTERM');
    await context.server.exited();
    await context.pool.end();
  });
  function current(): ServerContext {
    if (!context) {
      throw new Error('the server under test did not start (is Docker running? see the beforeAll error)');
    }
    return context;
  }
  return current;
}

// The notification requests logged so far for one appointment.
export function notificationsFor(context: ServerContext, kind: NotificationKind, appointmentId: string): number {
  return context.server.logLines().filter((line) => line.msg === notificationMessage(kind) && line.appointmentId === appointmentId).length;
}

let sentinelSlot = 0;
const SENTINEL_BASE_MS = Date.parse('2031-01-01T00:00:00Z');
const SLOT_MS = 15 * 60_000;

// Proves that every log line written before this call has been read: it books a sentinel appointment
// (tenant B, doctor 2) and waits for its confirmation line. stdout is one ordered stream, so seeing the
// sentinel means nothing earlier is still in flight. Use it before asserting that something was NOT logged.
export async function flushLogs(context: ServerContext): Promise<void> {
  sentinelSlot += 1;
  const scheduledAt = new Date(SENTINEL_BASE_MS + sentinelSlot * SLOT_MS).toISOString();
  const created = await call(context.baseUrl, 'POST', '/appointments', { token: TOKEN_B, json: booking(scheduledAt, DOCTOR_2) });
  if (created.status !== 201) {
    throw new Error(`sentinel booking failed: ${String(created.status)} ${created.text}`);
  }
  const { id } = dataOf(created);
  await context.server.waitForLog((line) => line.msg === notificationMessage('confirmation') && line.appointmentId === id, 'the sentinel confirmation');
}
