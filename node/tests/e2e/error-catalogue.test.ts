import { describe, expect, it } from 'vitest';
import { DOCTOR_1, PATIENT_1, TENANT_A } from '../support/fixtures.ts';
import { type ApiRequest, call } from './support/http-client.ts';
import { TOKEN_A, useE2eServer } from './support/e2e-server.ts';

const VALID = { doctor_id: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: '2030-01-15T14:00:00Z' };
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';
const COMPLETED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const AS_A = { token: TOKEN_A } as const;

interface ErrorCase {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly request: ApiRequest;
  readonly status: number;
  readonly code: string;
}

// Behavioral-contract §5 over the real stack; FIXED_NOW is 2030-01-15T13:00:00Z.
const CASES: readonly ErrorCase[] = [
  { name: 'no token', method: 'POST', path: '/appointments', request: { json: VALID }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'unknown token', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: { token: 'nope' }, status: 401, code: 'UNAUTHENTICATED' },
  {
    name: 'invalid JSON',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, rawBody: '{"doctor_id":', headers: { 'content-type': 'application/json' } },
    status: 400,
    code: 'MALFORMED_REQUEST',
  },
  {
    name: 'not JSON (text/plain)',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, rawBody: JSON.stringify(VALID), headers: { 'content-type': 'text/plain' } },
    status: 400,
    code: 'MALFORMED_REQUEST',
  },
  { name: 'missing body', method: 'POST', path: '/appointments', request: AS_A, status: 400, code: 'MALFORMED_REQUEST' },
  {
    name: 'missing scheduled_at',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, json: { doctor_id: DOCTOR_1, patient_id: PATIENT_1 } },
    status: 400,
    code: 'VALIDATION_FAILED',
  },
  {
    name: 'malformed doctor_id',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, json: { ...VALID, doctor_id: 'dr-house' } },
    status: 400,
    code: 'VALIDATION_FAILED',
  },
  {
    name: 'tenant_id in the body',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, json: { ...VALID, tenant_id: TENANT_A } },
    status: 400,
    code: 'VALIDATION_FAILED',
  },
  {
    name: 'scheduled_at without offset',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, json: { ...VALID, scheduled_at: '2030-01-15T14:00:00' } },
    status: 400,
    code: 'VALIDATION_FAILED',
  },
  { name: 'malformed path id', method: 'GET', path: '/appointments/123', request: AS_A, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'malformed doctor id', method: 'GET', path: '/doctors/abc/appointments', request: AS_A, status: 400, code: 'VALIDATION_FAILED' },
  {
    name: 'scheduled_at equal to FIXED_NOW',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, json: { ...VALID, scheduled_at: '2030-01-15T13:00:00Z' } },
    status: 400,
    code: 'SCHEDULED_AT_NOT_IN_FUTURE',
  },
  {
    name: 'scheduled_at off the grid',
    method: 'POST',
    path: '/appointments',
    request: { ...AS_A, json: { ...VALID, scheduled_at: '2030-01-15T14:07:00Z' } },
    status: 400,
    code: 'SCHEDULED_AT_NOT_ALIGNED',
  },
  { name: 'unknown id', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: AS_A, status: 404, code: 'APPOINTMENT_NOT_FOUND' },
  {
    name: 'cancel unknown id',
    method: 'POST',
    path: `/appointments/${UNKNOWN_ID}/cancel`,
    request: AS_A,
    status: 404,
    code: 'APPOINTMENT_NOT_FOUND',
  },
  {
    name: 'cancel a completed appointment',
    method: 'POST',
    path: `/appointments/${COMPLETED_ID}/cancel`,
    request: AS_A,
    status: 409,
    code: 'INVALID_STATE_TRANSITION',
  },
];

describe('E2E: error catalogue over HTTP (behavioral-contract §5)', () => {
  const server = useE2eServer();

  async function rowsAsJson(): Promise<string[]> {
    const { rows } = await server().database.pool.query<{ row: string }>('SELECT row_to_json(a)::text AS row FROM appointments a ORDER BY id');
    return rows.map((r) => r.row);
  }

  it.each(CASES)('$name → $status $code in the envelope; no row changes', async ({ method, path, request, status, code }) => {
    // Appointments can only become `completed` outside this API, so the fixture row is inserted with SQL.
    await server().database.pool.query(
      "INSERT INTO appointments (id, tenant_id, doctor_id, patient_id, scheduled_at, status) VALUES ($1, $2, $3, $4, '2030-01-15T10:00:00Z', 'completed')",
      [COMPLETED_ID, TENANT_A, DOCTOR_1, PATIENT_1],
    );
    const before = await rowsAsJson();

    const response = await call(server().baseUrl, method, path, request);

    expect(response.status).toBe(status);
    expect(response.contentType).toMatch(/^application\/json/);
    expect(response.json()).toEqual({ success: false, data: null, error: { code, message: expect.any(String) as unknown } });
    expect(await rowsAsJson()).toEqual(before);
  });

  it('409 SLOT_UNAVAILABLE when the slot is taken in the same tenant; the first booking is the only active row', async () => {
    const book = () => call(server().baseUrl, 'POST', '/appointments', { ...AS_A, json: VALID });
    const first = await book();

    const second = await book();

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.json()).toEqual({ success: false, data: null, error: { code: 'SLOT_UNAVAILABLE', message: expect.any(String) as unknown } });
    expect(second.text).not.toMatch(/unique_active_appointment|23505|duplicate key/);
    expect(await rowsAsJson()).toHaveLength(1);
  });
});
