import pg from 'pg';
import type { Logger } from '../application/ports.ts';
import type { Queryable } from './postgres-appointment-repository.ts';

// A request waits at most this long for a connection; then it fails (→ 500) instead of hanging.
const CONNECTION_TIMEOUT_MS = 5_000;

export function createPostgresPool(databaseUrl: string, logger: Logger): pg.Pool {
  const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS });
  // An idle client that loses its connection (database restart, network cut) makes the pool emit
  // 'error'. Without a listener Node treats it as an uncaught exception and the process exits.
  pool.on('error', (error) => {
    logger.error('idle PostgreSQL client failed; it was removed from the pool', { error });
  });
  return pool;
}

// pg-pool's pool.query() releases its client with the query's error, and pg-pool destroys a client
// released with an error. An expected 23505 (a slot conflict → 409) would then cost a new TCP
// connection and PostgreSQL backend each time; the M8 conflict-heavy k6 run exhausted the host's
// ephemeral ports that way (EADDRNOTAVAIL → 500). An ErrorResponse of severity ERROR leaves the
// session usable (the server follows it with ReadyForQuery), so the client goes back to the pool;
// anything else (FATAL, a broken socket, a timeout) still discards it.
export function reusingPoolQueries(pool: pg.Pool): Queryable {
  return {
    async query<R extends pg.QueryResultRow>(text: string, values: unknown[]): Promise<pg.QueryResult<R>> {
      const client = await pool.connect();
      try {
        const result = await client.query<R>(text, values);
        client.release();
        return result;
      } catch (error) {
        client.release(leavesSessionUsable(error) ? undefined : toError(error));
        throw error;
      }
    },
  };
}

function leavesSessionUsable(error: unknown): boolean {
  return error instanceof pg.DatabaseError && error.severity === 'ERROR';
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
