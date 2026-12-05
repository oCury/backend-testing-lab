import pg from 'pg';
import type { Logger } from '../application/ports.ts';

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
