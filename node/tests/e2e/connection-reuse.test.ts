import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1 } from '../support/fixtures.ts';
import { call } from './support/http-client.ts';
import { TOKEN_A, useE2eServer } from './support/e2e-server.ts';

const REPEATED_CONFLICTS = 20;
const SLOT = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' };

// Found by the M8 k6 conflict-heavy run (docs/performance.md): each 409 used to cost the server its
// PostgreSQL connection (and the next request a new one), until the host ran out of ephemeral
// ports. The composition root must keep pooled connections across expected conflicts.
describe('E2E: expected conflicts keep the server’s database connections', () => {
  const server = useE2eServer();

  // Backends of every other session on this database: the server's pool (and idle test-pool clients).
  async function otherBackends(): Promise<number[]> {
    const { rows } = await server().database.pool.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
       WHERE backend_type = 'client backend' AND datname = current_database() AND pid <> pg_backend_pid()
       ORDER BY pid`,
    );
    return rows.map((row) => row.pid);
  }

  it(`${String(REPEATED_CONFLICTS)} sequential 409 SLOT_UNAVAILABLE leave the server's connections in place`, async () => {
    const book = () => call(server().baseUrl, 'POST', '/appointments', { token: TOKEN_A, json: SLOT });
    expect((await book()).status).toBe(201);
    const before = await otherBackends();

    for (let attempt = 0; attempt < REPEATED_CONFLICTS; attempt += 1) {
      expect((await book()).status).toBe(409);
    }

    expect(before.length).toBeGreaterThan(0);
    expect(await otherBackends()).toEqual(before);
  });
});
