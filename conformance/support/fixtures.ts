// Shared test data. FIXED_NOW is the server clock in test mode; every slot below is after it.
export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const DOCTOR_1 = '11111111-1111-4111-8111-111111111111';
export const DOCTOR_2 = '44444444-4444-4444-8444-444444444444';
export const PATIENT_1 = '22222222-2222-4222-8222-222222222222';
export const TOKEN_A = 'conformance-token-tenant-a';
export const TOKEN_B = 'conformance-token-tenant-b';
export const FIXED_NOW = '2030-01-15T13:00:00Z';
export const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';

export interface BookingBody {
  readonly doctor_id: string;
  readonly patient_id: string;
  readonly scheduled_at: string;
}

export function booking(scheduledAt = '2030-01-15T14:00:00Z', doctorId = DOCTOR_1): BookingBody {
  return { doctor_id: doctorId, patient_id: PATIENT_1, scheduled_at: scheduledAt };
}

export function testModeEnvironment(databaseUrl: string): Record<string, string> {
  return {
    APP_ENV: 'test',
    PORT: '0',
    DATABASE_URL: databaseUrl,
    FIXED_NOW,
    TEST_AUTH_TOKENS: JSON.stringify({ [TOKEN_A]: TENANT_A, [TOKEN_B]: TENANT_B }),
  };
}
