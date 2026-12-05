import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, TENANT_A, TENANT_B } from '../support/fixtures.ts';
import { call } from './support/http-client.ts';
import { TOKEN_A, TOKEN_B, useE2eServer } from './support/e2e-server.ts';

const SLOT = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' };
const RANDOM_ID = '99999999-9999-4999-8999-999999999999';

// BR7 at the public boundary (spec §8.3, ADR-0003): tenant B's view of tenant A's data is exactly
// what it would see for an id that does not exist, and nothing B does changes A's row.
describe('E2E: tenant isolation at the API', () => {
  const server = useE2eServer();
  const as = (token: string) => (method: string, path: string, json?: unknown) =>
    call(server().baseUrl, method, path, { token, ...(json === undefined ? {} : { json }) });

  async function rowJson(id: string): Promise<string | undefined> {
    const { rows } = await server().database.pool.query<{ row: string }>(
      'SELECT row_to_json(a)::text AS row FROM appointments a WHERE id = $1',
      [id],
    );
    return rows[0]?.row;
  }

  async function bookForTenantA(): Promise<{ id: string; before: string | undefined }> {
    const created = await as(TOKEN_A)('POST', '/appointments', SLOT);
    const { id } = created.json<{ data: { id: string } }>().data;
    return { id, before: await rowJson(id) };
  }

  it("BR7: B's GET and cancel of A's id are byte-identical to a random id's 404, and A's row is unchanged", async () => {
    const { id, before } = await bookForTenantA();
    const asB = as(TOKEN_B);

    const getOfA = await asB('GET', `/appointments/${id}`);
    const getOfRandom = await asB('GET', `/appointments/${RANDOM_ID}`);
    const cancelOfA = await asB('POST', `/appointments/${id}/cancel`);
    const cancelOfRandom = await asB('POST', `/appointments/${RANDOM_ID}/cancel`);

    expect([getOfA.status, getOfRandom.status, cancelOfA.status, cancelOfRandom.status]).toEqual([404, 404, 404, 404]);
    expect(getOfA.json()).toMatchObject({ error: { code: 'APPOINTMENT_NOT_FOUND' } });
    expect(getOfA.text).toBe(getOfRandom.text);
    expect(cancelOfA.text).toBe(cancelOfRandom.text);
    expect(cancelOfA.text).toBe(getOfA.text);
    expect(await rowJson(id)).toBe(before);
    expect(server().notifier.callsOf('cancellation_notice').filter((c) => c.appointmentId === id)).toEqual([]);
  });

  it("BR7: B's list for the same doctor is empty, while A still sees its appointment", async () => {
    const { id } = await bookForTenantA();

    const listOfB = await as(TOKEN_B)('GET', `/doctors/${DOCTOR_1}/appointments`);
    const listOfA = await as(TOKEN_A)('GET', `/doctors/${DOCTOR_1}/appointments`);

    expect(listOfB.json()).toEqual({ success: true, data: [], error: null });
    expect(listOfA.json<{ data: { id: string }[] }>().data.map((a) => a.id)).toEqual([id]);
  });

  it('BR4: B can book the same doctor and slot that A holds; both rows are active, each in its own tenant', async () => {
    const { id: idOfA } = await bookForTenantA();

    const bookedByB = await as(TOKEN_B)('POST', '/appointments', SLOT);

    expect(bookedByB.status).toBe(201);
    const idOfB = bookedByB.json<{ data: { id: string } }>().data.id;
    const { rows } = await server().database.pool.query<{ id: string; tenant_id: string }>(
      "SELECT id, tenant_id FROM appointments WHERE status = 'scheduled' ORDER BY tenant_id",
    );
    expect(rows).toEqual([
      { id: idOfA, tenant_id: TENANT_A },
      { id: idOfB, tenant_id: TENANT_B },
    ]);
    expect(bookedByB.text).not.toContain(TENANT_B);
  });
});
