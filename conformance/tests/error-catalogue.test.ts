import { describe, expect, it } from 'vitest';
import { expectFailure } from '../support/assertions.ts';
import { insertCompleted, rowsAsJson } from '../support/database.ts';
import { booking, DOCTOR_1, FIXED_NOW, PATIENT_1, TENANT_A, TOKEN_A, UNKNOWN_ID } from '../support/fixtures.ts';
import { type ApiRequest, call } from '../support/http.ts';
import { useServer } from '../support/use-server.ts';

const COMPLETED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BODY_LIMIT_BYTES = 1_048_576;
const VALID = booking('2030-01-15T14:00:00Z');
const VALID_JSON = JSON.stringify(VALID);
const AS_A = { token: TOKEN_A } as const;

interface ErrorCase {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly request: ApiRequest;
  readonly status: number;
  readonly code: string;
}

const json = (rawBody: string | Uint8Array, contentType = 'application/json'): ApiRequest => ({ ...AS_A, rawBody, headers: { 'content-type': contentType } });
const withField = (name: string, value: unknown): Record<string, unknown> => ({ ...VALID, [name]: value });
const without = (name: keyof typeof VALID): Record<string, unknown> => Object.fromEntries(Object.entries(VALID).filter(([key]) => key !== name));
const paddedTo = (size: number): string => VALID_JSON + ' '.repeat(size - VALID_JSON.length);

// One row per code of the catalogue (contract §5), plus the edges of each code's "When" column.
const CASES: readonly ErrorCase[] = [
  // 401 — on every endpoint, before anything else (§1).
  { name: 'no Authorization header', method: 'POST', path: '/appointments', request: { json: VALID }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'unknown token', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: { token: 'nope' }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'other scheme', method: 'GET', path: `/doctors/${DOCTOR_1}/appointments`, request: { headers: { authorization: `Basic ${TOKEN_A}` } }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'two spaces after Bearer', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: { headers: { authorization: `Bearer  ${TOKEN_A}` } }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'text after the token', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: { headers: { authorization: `Bearer ${TOKEN_A} x` } }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'the token in another case', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: { token: TOKEN_A.toUpperCase() }, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'no token on cancel', method: 'POST', path: `/appointments/${COMPLETED_ID}/cancel`, request: {}, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'no token with a malformed path id', method: 'GET', path: '/appointments/123', request: {}, status: 401, code: 'UNAUTHENTICATED' },
  { name: 'no token with an unparseable body (auth first)', method: 'POST', path: '/appointments', request: { rawBody: '{', headers: { 'content-type': 'text/plain' } }, status: 401, code: 'UNAUTHENTICATED' },
  // 400 MALFORMED_REQUEST — create only.
  { name: 'no body', method: 'POST', path: '/appointments', request: AS_A, status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'empty body', method: 'POST', path: '/appointments', request: json(''), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'whitespace-only body', method: 'POST', path: '/appointments', request: json('   '), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'invalid JSON', method: 'POST', path: '/appointments', request: json('{"doctor_id":'), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'two JSON documents', method: 'POST', path: '/appointments', request: json(`${VALID_JSON} {}`), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'Content-Type text/plain', method: 'POST', path: '/appointments', request: json(VALID_JSON, 'text/plain'), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'Content-Type application/jsonx', method: 'POST', path: '/appointments', request: json(VALID_JSON, 'application/jsonx'), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'Content-Type listing two media types', method: 'POST', path: '/appointments', request: json(VALID_JSON, 'application/json, text/plain'), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'a body without Content-Type', method: 'POST', path: '/appointments', request: { ...AS_A, rawBody: new TextEncoder().encode(VALID_JSON) }, status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'a body of 1 MiB + 1 byte', method: 'POST', path: '/appointments', request: json(paddedTo(BODY_LIMIT_BYTES + 1)), status: 400, code: 'MALFORMED_REQUEST' },
  { name: 'invalid JSON with a malformed field (JSON before schema)', method: 'POST', path: '/appointments', request: json('{"doctor_id":"x",'), status: 400, code: 'MALFORMED_REQUEST' },
  // 400 VALIDATION_FAILED — valid JSON, wrong shape.
  { name: 'a JSON array', method: 'POST', path: '/appointments', request: json('[]'), status: 400, code: 'VALIDATION_FAILED' },
  { name: 'JSON null', method: 'POST', path: '/appointments', request: json('null'), status: 400, code: 'VALIDATION_FAILED' },
  { name: 'an empty object', method: 'POST', path: '/appointments', request: json('{}'), status: 400, code: 'VALIDATION_FAILED' },
  { name: 'missing scheduled_at', method: 'POST', path: '/appointments', request: { ...AS_A, json: without('scheduled_at') }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'tenant_id in the body', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('tenant_id', TENANT_A) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'an unknown field', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('notes', null) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'a "__proto__" field', method: 'POST', path: '/appointments', request: json(`${VALID_JSON.slice(0, -1)},"__proto__":{}}`), status: 400, code: 'VALIDATION_FAILED' },
  { name: 'a field name in upper case', method: 'POST', path: '/appointments', request: { ...AS_A, json: { DOCTOR_ID: DOCTOR_1, patient_id: PATIENT_1, scheduled_at: VALID.scheduled_at } }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'doctor_id null', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('doctor_id', null) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'doctor_id a number', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('doctor_id', 42) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'doctor_id not a UUID', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('doctor_id', 'dr-house') }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'patient_id in braces', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('patient_id', `{${PATIENT_1}}`) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'patient_id as a URN', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('patient_id', `urn:uuid:${PATIENT_1}`) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'patient_id without hyphens', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('patient_id', PATIENT_1.replaceAll('-', '')) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'scheduled_at a number', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', 1_893_506_400_000) }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'malformed id AND a past instant (schema before domain)', method: 'POST', path: '/appointments', request: { ...AS_A, json: { ...withField('doctor_id', 'x'), scheduled_at: '2020-01-01T00:00:00Z' } }, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'malformed path id (GET)', method: 'GET', path: '/appointments/123', request: AS_A, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'malformed doctor id (list)', method: 'GET', path: '/doctors/abc/appointments', request: AS_A, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'malformed path id (cancel)', method: 'POST', path: '/appointments/not-a-uuid/cancel', request: AS_A, status: 400, code: 'VALIDATION_FAILED' },
  { name: 'a 5000-character path id', method: 'GET', path: `/appointments/${'a'.repeat(5000)}`, request: AS_A, status: 400, code: 'VALIDATION_FAILED' },
  // 400 domain rules — future first, then the grid.
  { name: 'scheduled_at equal to FIXED_NOW (BR2)', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', FIXED_NOW) }, status: 400, code: 'SCHEDULED_AT_NOT_IN_FUTURE' },
  { name: 'scheduled_at one slot before FIXED_NOW', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', '2030-01-15T12:45:00Z') }, status: 400, code: 'SCHEDULED_AT_NOT_IN_FUTURE' },
  { name: 'past AND off the grid (future rule first)', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', '2030-01-15T12:07:00Z') }, status: 400, code: 'SCHEDULED_AT_NOT_IN_FUTURE' },
  { name: 'scheduled_at off the grid (D1)', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', '2030-01-15T14:07:00Z') }, status: 400, code: 'SCHEDULED_AT_NOT_ALIGNED' },
  { name: 'scheduled_at with seconds', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', '2030-01-15T14:00:30Z') }, status: 400, code: 'SCHEDULED_AT_NOT_ALIGNED' },
  { name: 'scheduled_at .5 s (a decimal fraction: 500 ms)', method: 'POST', path: '/appointments', request: { ...AS_A, json: withField('scheduled_at', '2030-01-15T14:00:00.5Z') }, status: 400, code: 'SCHEDULED_AT_NOT_ALIGNED' },
  // 404 — unknown ids (another tenant's ids: tenant-isolation.test.ts).
  { name: 'GET an unknown id', method: 'GET', path: `/appointments/${UNKNOWN_ID}`, request: AS_A, status: 404, code: 'APPOINTMENT_NOT_FOUND' },
  { name: 'cancel an unknown id', method: 'POST', path: `/appointments/${UNKNOWN_ID}/cancel`, request: AS_A, status: 404, code: 'APPOINTMENT_NOT_FOUND' },
  // 409 INVALID_STATE_TRANSITION (SLOT_UNAVAILABLE: below and concurrency.test.ts).
  { name: 'cancel a completed appointment', method: 'POST', path: `/appointments/${COMPLETED_ID}/cancel`, request: AS_A, status: 409, code: 'INVALID_STATE_TRANSITION' },
];

// scheduled_at must match `YYYY-MM-DDTHH:mm:ss[.f{1,3}](Z|±hh:mm)` and name an existing instant (§2 rule 4).
const MALFORMED_TIMESTAMPS = [
  '2030-01-15T14:00:00', // no offset
  '2030-01-15 14:00:00Z', // space instead of T
  '2030-01-15t14:00:00z', // lower-case t and z
  '2030-01-15', // date only
  '2030-02-29T14:00:00Z', // 2030 is not a leap year
  '2030-04-31T14:00:00Z', // April has 30 days
  '2030-13-01T14:00:00Z', // month 13
  '2030-01-15T24:00:00Z', // hour 24
  '2030-01-15T14:60:00Z', // minute 60
  '2030-01-15T14:00:60Z', // leap second
  '2030-01-15T14:00:00.0000Z', // 4 fraction digits
  '2030-01-15T14:00:00.Z', // empty fraction
  '2030-01-15T14:00:00+24:00', // offset beyond ±23:59
  '2030-01-15T14:00:00+01:60', // offset minutes 60
  '2030-01-15T14:00:00+0100', // offset without a colon
  ' 2030-01-15T14:00:00Z', // leading space
  '+002030-01-15T14:00:00Z', // expanded year
  '9999-12-31T23:30:00-23:45', // on the grid, but its UTC instant is in year 10000 (§2 timestamp rule 5)
];

describe('conformance: error catalogue (contract §5) and validation order', () => {
  const ctx = useServer();

  it.each(CASES)('$name → $status $code, and no row changes', async ({ method, path, request, status, code }) => {
    await insertCompleted(ctx().pool, COMPLETED_ID);
    const before = await rowsAsJson(ctx().pool);

    const response = await call(ctx().baseUrl, method, path, request);

    expectFailure(response, status, code);
    expect(await rowsAsJson(ctx().pool)).toEqual(before);
  });

  it.each(MALFORMED_TIMESTAMPS)('scheduled_at %j → 400 VALIDATION_FAILED', async (scheduledAt) => {
    const response = await call(ctx().baseUrl, 'POST', '/appointments', { ...AS_A, json: withField('scheduled_at', scheduledAt) });

    expectFailure(response, 400, 'VALIDATION_FAILED');
    expect(await rowsAsJson(ctx().pool)).toEqual([]);
  });

  it.each([
    ['Content-Type with a charset', json(VALID_JSON, 'application/json; charset=utf-8')],
    ['Content-Type in upper case', json(VALID_JSON, 'Application/JSON')],
    ['a body of exactly 1 MiB', json(paddedTo(BODY_LIMIT_BYTES))],
    ['the Bearer scheme in lower case', { rawBody: VALID_JSON, headers: { 'content-type': 'application/json', authorization: `bearer ${TOKEN_A}` } }],
  ])('accepts %s → 201', async (_name, request) => {
    const response = await call(ctx().baseUrl, 'POST', '/appointments', request);

    expect(response.status).toBe(201);
  });

  it('409 SLOT_UNAVAILABLE for a second active booking of the slot (BR3); no database detail leaks, one row remains', async () => {
    const first = await call(ctx().baseUrl, 'POST', '/appointments', { ...AS_A, json: VALID });

    const second = await call(ctx().baseUrl, 'POST', '/appointments', { ...AS_A, json: VALID });

    expect(first.status).toBe(201);
    expectFailure(second, 409, 'SLOT_UNAVAILABLE');
    expect(second.text).not.toMatch(/unique_active_appointment|23505|duplicate key/);
    expect(await rowsAsJson(ctx().pool)).toHaveLength(1);
  });
});
