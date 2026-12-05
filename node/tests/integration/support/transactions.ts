import { setTimeout as delay } from 'node:timers/promises';
import type pg from 'pg';

// Helpers for the barrier-coordinated concurrency test (docs/testing-strategy.md §6.2).
// Every wait is bounded, so a regression fails fast instead of hanging the run.

export const LOCK_WAIT_DEADLINE_MS = 5_000;
const POLL_INTERVAL_MS = 10;
const SESSION_TIMEOUTS_SQL = "SET lock_timeout = '5s'; SET statement_timeout = '10s'";

export interface TransactionSession {
  readonly client: pg.PoolClient;
  readonly pid: number;
  release(): Promise<void>;
}

// Checks out a dedicated connection, bounds its waits, and opens a transaction the test controls.
export async function beginSession(pool: pg.Pool): Promise<TransactionSession> {
  const client = await pool.connect();
  try {
    await client.query(SESSION_TIMEOUTS_SQL);
    const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await client.query('BEGIN');
    return { client, pid: rows[0]?.pid ?? -1, release: () => endSession(client) };
  } catch (error) {
    client.release(true);
    throw error;
  }
}

// Always leaves the connection clean: a no-op ROLLBACK after COMMIT, and the client is discarded.
async function endSession(client: pg.PoolClient): Promise<void> {
  try {
    await client.query('ROLLBACK');
  } finally {
    client.release(true);
  }
}

// Polls pg_stat_activity until the backend is blocked on a heavyweight lock (the barrier).
export async function waitUntilBlockedOnLock(pool: pg.Pool, pid: number): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_DEADLINE_MS;
  while (Date.now() < deadline) {
    const { rows } = await pool.query<{ wait_event_type: string | null }>(
      'SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1',
      [pid],
    );
    if (rows[0]?.wait_event_type === 'Lock') {
      return;
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error(`backend ${String(pid)} did not block on a lock within ${String(LOCK_WAIT_DEADLINE_MS)} ms`);
}

// Turns a promise into its outcome so a pending rejection is never unhandled while the test waits.
export function settle<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}
