import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { SlotUnavailableError } from '../../src/domain/errors.ts';
import { PostgresAppointmentRepository } from '../../src/infrastructure/postgres-appointment-repository.ts';
import { reusingPoolQueries } from '../../src/infrastructure/postgres-pool.ts';
import { storedAppointment } from '../support/fixtures.ts';
import { useTestDatabase } from './support/postgres.ts';

// Found by the M8 k6 conflict-heavy run: pg-pool's pool.query() hands the query error to
// client.release(err), and pg-pool then DESTROYS that connection. Every expected 409 cost a new TCP
// connection and backend, until the host ran out of ephemeral ports (EADDRNOTAVAIL → 500).
const database = useTestDatabase();

describe('reusingPoolQueries: the pool keeps its connection after an error the server reported', () => {
  const pools: pg.Pool[] = [];

  afterEach(async () => {
    await Promise.all(pools.splice(0).map((pool) => pool.end()));
  });

  function singleConnectionPool(): pg.Pool {
    const pool = new pg.Pool({ connectionString: database().connectionUri, max: 1 });
    pools.push(pool);
    return pool;
  }

  async function backendPid(pool: pg.Pool): Promise<number> {
    const { rows } = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    return rows[0]?.pid ?? -1;
  }

  it('a slot conflict (23505) leaves the same backend connection in the pool', async () => {
    const pool = singleConnectionPool();
    const repository = new PostgresAppointmentRepository(reusingPoolQueries(pool));
    await repository.create(storedAppointment());
    const before = await backendPid(pool);

    await expect(repository.create(storedAppointment({ id: crypto.randomUUID() }))).rejects.toBeInstanceOf(SlotUnavailableError);

    expect(await backendPid(pool)).toBe(before);
  });

  it('a FATAL error (the backend was terminated) still discards the client, and the pool recovers', async () => {
    const pool = singleConnectionPool();
    const queries = reusingPoolQueries(pool);
    const before = await backendPid(pool);

    await expect(queries.query('SELECT pg_terminate_backend(pg_backend_pid())', [])).rejects.toMatchObject({ severity: 'FATAL', code: '57P01' });

    const after = await backendPid(pool);
    expect(after).toBeGreaterThan(0);
    expect(after).not.toBe(before);
  });
});
