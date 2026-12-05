import { describe, expect, it } from 'vitest';
import { expectFailure, expectSuccess } from '../support/assertions.ts';
import { booking, TENANT_A, TOKEN_A } from '../support/fixtures.ts';
import { type ApiResponse, call, dataOf } from '../support/http.ts';
import { rowsOfTenant } from '../support/database.ts';
import { flushLogs, notificationsFor, useServer } from '../support/use-server.ts';

const CONCURRENT_REQUESTS = 10;

// Contract §7 at the public boundary. These are the naive variants (all requests fired at once); the
// guarantee itself is proven per stack by the barrier-coordinated integration tests.
describe('conformance: concurrency guarantees (contract §7)', () => {
  const ctx = useServer();
  const fire = (method: string, path: string, json?: unknown): Promise<ApiResponse[]> =>
    Promise.all(Array.from({ length: CONCURRENT_REQUESTS }, () => call(ctx().baseUrl, method, path, { token: TOKEN_A, ...(json === undefined ? {} : { json }) })));

  it(`${String(CONCURRENT_REQUESTS)} concurrent POSTs for one slot → exactly one 201, the rest 409 SLOT_UNAVAILABLE, one row, one confirmation`, async () => {
    const responses = await fire('POST', '/appointments', booking());

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status !== 201);
    expect(created).toHaveLength(1);
    for (const conflict of conflicts) {
      expectFailure(conflict, 409, 'SLOT_UNAVAILABLE');
    }
    const winner = dataOf(created[0]!).id;
    expect(await rowsOfTenant(ctx().pool, TENANT_A)).toEqual([{ id: winner, status: 'scheduled' }]);
    await flushLogs(ctx());
    expect(notificationsFor(ctx(), 'confirmation', winner)).toBe(1);
  });

  it(`${String(CONCURRENT_REQUESTS)} concurrent cancels of one appointment → all 200 cancelled, exactly one cancellation notice`, async () => {
    const appointment = dataOf((await call(ctx().baseUrl, 'POST', '/appointments', { token: TOKEN_A, json: booking() })));

    const responses = await fire('POST', `/appointments/${appointment.id}/cancel`);
    await flushLogs(ctx());

    for (const response of responses) {
      expectSuccess(response, 200, { ...appointment, status: 'cancelled' });
    }
    expect(notificationsFor(ctx(), 'cancellation_notice', appointment.id)).toBe(1);
  });
});
