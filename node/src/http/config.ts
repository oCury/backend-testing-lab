import { z } from 'zod';
import type { TenantId } from '../domain/ids.ts';
import { parseRfc3339 } from './rfc3339.ts';
import { uuid } from './schemas.ts';

// Environment variables shared by the Node and Go servers (behavioral-contract §1, README).
export const TEST_APP_ENV = 'test';
export const DEFAULT_PORT = 3000;
const MAX_PORT = 65_535;
const PORT_PATTERN = /^\d+$/;
const POSTGRES_URL_PATTERN = /^postgres(ql)?:\/\//;
const MIN_DATABASE_PORT = 1;
// libpq's sslmode values: the ones both drivers (node-postgres, pgx) understand.
const SSL_MODES: ReadonlySet<string> = new Set(['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full']);
const INVALID_DATABASE_URL =
  'DATABASE_URL is required and must be a postgres:// or postgresql:// URL (port 1-65535, sslmode one of disable, allow, prefer, require, verify-ca, verify-full)';

export interface AppConfig {
  readonly appEnv: string;
  readonly port: number;
  readonly databaseUrl: string;
  // Test mode only (APP_ENV=test): a frozen clock and the static bearer-token table.
  readonly fixedNow: Date | null;
  readonly testAuthTokens: ReadonlyMap<string, TenantId> | null;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type Environment = Readonly<Record<string, string | undefined>>;

// Fails fast with a ConfigError naming the variable; values are never echoed (DATABASE_URL may hold
// a password). A variable counts as set when it is present at all, even empty.
export function loadConfig(env: Environment): AppConfig {
  const appEnv = env.APP_ENV;
  if (appEnv === undefined || appEnv === '') {
    throw new ConfigError('APP_ENV is required (for example "test" or "production")');
  }
  const isTestMode = appEnv === TEST_APP_ENV;
  return {
    appEnv,
    port: parsePort(env.PORT),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    fixedNow: testOnly('FIXED_NOW', env.FIXED_NOW, isTestMode, parseFixedNow),
    testAuthTokens: testOnly('TEST_AUTH_TOKENS', env.TEST_AUTH_TOKENS, isTestMode, parseTestAuthTokens),
  };
}

function testOnly<T>(name: string, raw: string | undefined, isTestMode: boolean, parse: (raw: string) => T): T | null {
  if (raw === undefined) {
    return null;
  }
  if (!isTestMode) {
    throw new ConfigError(`${name} is only allowed when APP_ENV=${TEST_APP_ENV}; refusing to start`);
  }
  return parse(raw);
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_PORT;
  }
  const port = PORT_PATTERN.test(raw) ? Number(raw) : Number.NaN;
  if (!(port >= 0 && port <= MAX_PORT)) {
    throw new ConfigError(`PORT must be an integer from 0 to ${String(MAX_PORT)}`);
  }
  return port;
}

// The checks a driver would otherwise only make at the first query (the pool connects lazily): the
// server refuses to start instead of listening with a pool that can never connect.
function parseDatabaseUrl(raw: string | undefined): string {
  if (raw === undefined || !POSTGRES_URL_PATTERN.test(raw)) {
    throw new ConfigError(INVALID_DATABASE_URL);
  }
  const url = parseUrl(raw);
  if (!hasValidDatabasePort(url) || !hasValidSslMode(url)) {
    throw new ConfigError(INVALID_DATABASE_URL);
  }
  return raw;
}

// Absent, or exactly one libpq value (a repeated sslmode is ambiguous between drivers).
function hasValidSslMode(url: URL): boolean {
  const modes = url.searchParams.getAll('sslmode');
  return modes.length === 0 || (modes.length === 1 && SSL_MODES.has(modes[0] ?? ''));
}

function parseUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    // The parser's message would quote the URL, password included: never rethrow it.
    throw new ConfigError(INVALID_DATABASE_URL);
  }
}

// URL already rejects a non-numeric port or one above 65535; an empty port means the default (5432).
function hasValidDatabasePort(url: URL): boolean {
  return url.port === '' || Number(url.port) >= MIN_DATABASE_PORT;
}

function parseFixedNow(raw: string): Date {
  const instant = parseRfc3339(raw);
  if (instant === null) {
    throw new ConfigError('FIXED_NOW must be an RFC 3339 date-time with an offset, e.g. 2030-01-15T13:00:00Z');
  }
  return instant;
}

// Token → tenant UUID. Tokens are opaque but contain no whitespace (they travel in a Bearer header).
const tokenTable = z.record(z.string().regex(/^\S+$/), uuid);

function parseTestAuthTokens(raw: string): ReadonlyMap<string, TenantId> {
  const result = tokenTable.safeParse(parseJson(raw));
  if (!result.success) {
    throw new ConfigError('TEST_AUTH_TOKENS must be a JSON object mapping non-empty tokens to tenant UUIDs');
  }
  return new Map(Object.entries(result.data));
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new ConfigError('TEST_AUTH_TOKENS must be valid JSON');
  }
}
