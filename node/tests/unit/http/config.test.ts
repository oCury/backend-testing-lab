import { describe, expect, it } from 'vitest';
import { ConfigError, type Environment, loadConfig } from '../../../src/http/config.ts';
import { TENANT_A, TENANT_B } from '../../support/fixtures.ts';

const DATABASE_URL = 'postgres://app:s3cret-password@db.internal:5432/appointments?sslmode=disable';

const TEST_ENV: Environment = {
  APP_ENV: 'test',
  PORT: '0',
  DATABASE_URL,
  FIXED_NOW: '2030-01-15T13:00:00Z',
  TEST_AUTH_TOKENS: JSON.stringify({ 'token-a': TENANT_A, 'token-b': TENANT_B.toUpperCase() }),
};

const PRODUCTION_ENV: Environment = { APP_ENV: 'production', PORT: '8080', DATABASE_URL };

function configErrorOf(env: Environment): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected loadConfig to throw a ConfigError');
}

describe('loadConfig (behavioral-contract §1: APP_ENV, PORT, DATABASE_URL, FIXED_NOW, TEST_AUTH_TOKENS)', () => {
  it('reads a complete test-mode environment, including the fixed clock and the token table', () => {
    const config = loadConfig(TEST_ENV);

    expect(config.appEnv).toBe('test');
    expect(config.port).toBe(0);
    expect(config.databaseUrl).toBe(DATABASE_URL);
    expect(config.fixedNow?.toISOString()).toBe('2030-01-15T13:00:00.000Z');
    expect(config.testAuthTokens).toEqual(
      new Map([
        ['token-a', TENANT_A],
        ['token-b', TENANT_B],
      ]),
    );
  });

  it('runs outside test mode without the test-only settings; PORT defaults to 3000', () => {
    const config = loadConfig({ APP_ENV: 'production', DATABASE_URL });

    expect(config).toEqual({ appEnv: 'production', port: 3000, databaseUrl: DATABASE_URL, fixedNow: null, testAuthTokens: null });
  });

  it.each([
    ['FIXED_NOW', { ...PRODUCTION_ENV, FIXED_NOW: '2030-01-15T13:00:00Z' }],
    ['TEST_AUTH_TOKENS', { ...PRODUCTION_ENV, TEST_AUTH_TOKENS: JSON.stringify({ t: TENANT_A }) }],
    ['FIXED_NOW', { ...PRODUCTION_ENV, APP_ENV: 'TEST', FIXED_NOW: '2030-01-15T13:00:00Z' }],
    ['TEST_AUTH_TOKENS', { ...PRODUCTION_ENV, APP_ENV: 'development', TEST_AUTH_TOKENS: '' }],
  ])('refuses to start when %s is set and APP_ENV is not exactly "test"', (variable, env) => {
    expect(configErrorOf(env).message).toContain(variable);
  });

  it.each([
    ['APP_ENV', { PORT: '3000', DATABASE_URL }],
    ['APP_ENV', { APP_ENV: '', DATABASE_URL }],
    ['DATABASE_URL', { APP_ENV: 'production' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'mysql://db/appointments' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'postgres://user:s3cret@db:notaport/appointments' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'postgres://user:s3cret@db:0/appointments' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'postgres://user:s3cret@db:65536/appointments' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'postgres://user:s3cret@db/appointments?sslmode=bogus' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'postgres://user:s3cret@db/appointments?sslmode=' }],
    ['DATABASE_URL', { APP_ENV: 'production', DATABASE_URL: 'postgres://user:s3cret@db/appointments?sslmode=disable&sslmode=bogus' }],
    ['PORT', { ...PRODUCTION_ENV, PORT: 'http' }],
    ['PORT', { ...PRODUCTION_ENV, PORT: '65536' }],
    ['PORT', { ...PRODUCTION_ENV, PORT: '-1' }],
    ['PORT', { ...PRODUCTION_ENV, PORT: '80.5' }],
    ['PORT', { ...PRODUCTION_ENV, PORT: '' }],
    ['FIXED_NOW', { ...TEST_ENV, FIXED_NOW: '2030-01-15T13:00:00' }],
    ['TEST_AUTH_TOKENS', { ...TEST_ENV, TEST_AUTH_TOKENS: '{not json' }],
    ['TEST_AUTH_TOKENS', { ...TEST_ENV, TEST_AUTH_TOKENS: JSON.stringify([TENANT_A]) }],
    ['TEST_AUTH_TOKENS', { ...TEST_ENV, TEST_AUTH_TOKENS: JSON.stringify({ t: 'tenant-a' }) }],
    ['TEST_AUTH_TOKENS', { ...TEST_ENV, TEST_AUTH_TOKENS: JSON.stringify({ t: 42 }) }],
    ['TEST_AUTH_TOKENS', { ...TEST_ENV, TEST_AUTH_TOKENS: JSON.stringify({ 'two words': TENANT_A }) }],
    ['TEST_AUTH_TOKENS', { ...TEST_ENV, TEST_AUTH_TOKENS: JSON.stringify({ '': TENANT_A }) }],
  ])('rejects an invalid %s, naming the variable', (variable, env) => {
    expect(configErrorOf(env).message).toContain(variable);
  });

  // §1.1: a URL the PostgreSQL drivers can parse. The sslmode values are libpq's.
  it.each([
    'postgresql://app@db/appointments',
    'postgres://app@db:1/appointments',
    'postgres://app@db:65535/appointments',
    ...['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'].map((mode) => `postgres://app@db/appointments?sslmode=${mode}`),
  ])('accepts the DATABASE_URL %s', (databaseUrl) => {
    expect(loadConfig({ APP_ENV: 'production', DATABASE_URL: databaseUrl }).databaseUrl).toBe(databaseUrl);
  });

  it('never echoes the DATABASE_URL (it can hold a password) in an error', () => {
    const errors = ['redis://user:s3cret-password@cache', 'postgres://user:s3cret-password@db:notaport/x', 'postgres://user:s3cret-password@db/x?sslmode=bogus'].map(
      (databaseUrl) => configErrorOf({ ...PRODUCTION_ENV, DATABASE_URL: databaseUrl }).message,
    );

    expect(errors.join('\n')).not.toContain('s3cret-password');
  });
});
