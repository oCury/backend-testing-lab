import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1 } from '../support/fixtures.ts';
import { call } from './support/http-client.ts';
import { TOKEN_A, useE2eServer } from './support/e2e-server.ts';

const CONCURRENT_REQUESTS = 10;
const SLOT = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' };

// BR3 / behavioral-contract §7 at the public boundary: N clients race for one slot over real HTTP.
// This is the naive variant (no barrier): it shows the observable outcome; the guarantee itself is
// proven by the barrier-coordinated integration test (testing-strategy §6.2).
describe('E2E: concurrent booking of one slot', () => {
  const server = useE2eServer();

  it(`${String(CONCURRENT_REQUESTS)} concurrent POSTs → exactly one 201, the rest 409 SLOT_UNAVAILABLE, one row, one confirmation`, async () => {
    const book = () => call(server().baseUrl, 'POST', '/appointments', { token: TOKEN_A, json: SLOT });

    const responses = await Promise.all(Array.from({ length: CONCURRENT_REQUESTS }, book));

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(CONCURRENT_REQUESTS - 1);
    for (const conflict of conflicts) {
      expect(conflict.json()).toEqual({ success: false, data: null, error: { code: 'SLOT_UNAVAILABLE', message: expect.any(String) as unknown } });
    }
    const winnerId = created[0]?.json<{ data: { id: string } }>().data.id;
    const { rows } = await server().database.pool.query<{ id: string }>('SELECT id FROM appointments');
    expect(rows).toEqual([{ id: winnerId }]);
    expect(server().notifier.callsOf('confirmation').filter((c) => c.appointmentId === winnerId)).toHaveLength(1);
    expect(server().notifier.calls).toHaveLength(1);
  });
});
