import { describe, expect, it } from 'vitest';
import { expectFailure, expectSuccess } from '../support/assertions.ts';
import { rowsAsJson } from '../support/database.ts';
import { booking, DOCTOR_1, TENANT_A, TENANT_B, TOKEN_A, TOKEN_B, UNKNOWN_ID } from '../support/fixtures.ts';
import { type AppointmentData, call, dataOf } from '../support/http.ts';
import { flushLogs, notificationsFor, useServer } from '../support/use-server.ts';

// BR7 / ADR-0003 at the public boundary: another tenant's id is indistinguishable from one that does not
// exist, byte for byte, and nothing tenant B does changes tenant A's data.
describe('conformance: tenant isolation (BR4, BR7)', () => {
  const ctx = useServer();
  const as = (token: string) => (method: string, path: string, json?: unknown) => call(ctx().baseUrl, method, path, { token, ...(json === undefined ? {} : { json }) });

  async function bookForTenantA(): Promise<AppointmentData> {
    return dataOf(await as(TOKEN_A)('POST', '/appointments', booking()));
  }

  it("B's GET and cancel of A's id are byte-identical to a random id's 404; A's row and notices are unchanged", async () => {
    const appointment = await bookForTenantA();
    const before = await rowsAsJson(ctx().pool);
    const asB = as(TOKEN_B);

    const getOfA = await asB('GET', `/appointments/${appointment.id}`);
    const getOfRandom = await asB('GET', `/appointments/${UNKNOWN_ID}`);
    const cancelOfA = await asB('POST', `/appointments/${appointment.id}/cancel`);
    const cancelOfRandom = await asB('POST', `/appointments/${UNKNOWN_ID}/cancel`);
    await flushLogs(ctx());

    expectFailure(getOfA, 404, 'APPOINTMENT_NOT_FOUND');
    expect([getOfRandom.status, cancelOfA.status, cancelOfRandom.status]).toEqual([404, 404, 404]);
    expect(getOfA.text).toBe(getOfRandom.text);
    expect(cancelOfA.text).toBe(cancelOfRandom.text);
    expect(cancelOfA.text).toBe(getOfA.text);
    expect((await rowsAsJson(ctx().pool)).filter((row) => row.includes(appointment.id))).toEqual(before);
    expect(notificationsFor(ctx(), 'cancellation_notice', appointment.id)).toBe(0);
    expectSuccess(await as(TOKEN_A)('GET', `/appointments/${appointment.id}`), 200, appointment);
  });

  it("B's list for the same doctor is empty while A still sees its appointment", async () => {
    const appointment = await bookForTenantA();

    const listOfB = await as(TOKEN_B)('GET', `/doctors/${DOCTOR_1}/appointments`);
    const listOfA = await as(TOKEN_A)('GET', `/doctors/${DOCTOR_1}/appointments`);

    expectSuccess(listOfB, 200, []);
    expectSuccess(listOfA, 200, [appointment]);
  });

  it('B can book the doctor and slot that A holds (BR4): two active rows, one per tenant, no tenant_id in the body', async () => {
    const ofA = await bookForTenantA();

    const bookedByB = await as(TOKEN_B)('POST', '/appointments', booking());

    expect(bookedByB.status).toBe(201);
    expect(bookedByB.text).not.toContain(TENANT_B);
    const { rows } = await ctx().pool.query<{ id: string; tenant_id: string }>(
      "SELECT id::text, tenant_id::text FROM appointments WHERE status = 'scheduled' ORDER BY tenant_id",
    );
    expect(rows).toEqual([
      { id: ofA.id, tenant_id: TENANT_A },
      { id: dataOf(bookedByB).id, tenant_id: TENANT_B },
    ]);
  });
});
