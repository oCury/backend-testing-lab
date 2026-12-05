import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { resolveBinary } from 'dbmate';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach } from 'vitest';

// Integration database lifecycle (docs/testing-strategy.md §5):
// one PostgreSQL 16 container per test file, dynamic host port, the REAL shared migrations applied
// with dbmate, TRUNCATE between tests, and the pool closed BEFORE the container is stopped.
// There is deliberately no in-memory fallback: if Docker is unavailable, start() throws.

const POSTGRES_IMAGE = 'postgres:16-alpine';
const MIGRATIONS_DIR = fileURLToPath(new URL('../../../../db/migrations', import.meta.url));
const POOL_MAX_CONNECTIONS = 20;

const execFileAsync = promisify(execFile);

export interface TestDatabase {
  readonly pool: pg.Pool;
  readonly connectionUri: string;
  readonly hostPort: number;
  truncate(): Promise<void>;
  stop(): Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  // PostgreSqlContainer waits for the "ready to accept connections" log and the port: no sleeps.
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  try {
    const connectionUri = container.getConnectionUri();
    await applyMigrations(connectionUri);
    const pool = new pg.Pool({ connectionString: connectionUri, max: POOL_MAX_CONNECTIONS });
    return {
      pool,
      connectionUri,
      hostPort: container.getPort(),
      truncate: async () => {
        await pool.query('TRUNCATE appointments');
      },
      stop: () => closePoolThenStop(pool, container),
    };
  } catch (error) {
    await container.stop();
    throw error;
  }
}

export function applyMigrations(connectionUri: string): Promise<void> {
  return runDbmate(connectionUri, 'migrate');
}

// Runs the same dbmate binary and the same db/migrations files as development (ADR-0007).
export async function runDbmate(connectionUri: string, command: 'migrate' | 'rollback'): Promise<void> {
  const url = new URL(connectionUri);
  url.searchParams.set('sslmode', 'disable');
  const args = ['--url', url.toString(), '--migrations-dir', MIGRATIONS_DIR, '--no-dump-schema', command];
  await execFileAsync(resolveBinary(), args);
}

async function closePoolThenStop(pool: pg.Pool, container: StartedPostgreSqlContainer): Promise<void> {
  try {
    await pool.end();
  } finally {
    await container.stop();
  }
}

// Registers the per-file lifecycle hooks and returns an accessor for the started database.
export function useTestDatabase(): () => TestDatabase {
  let database: TestDatabase | undefined;
  beforeAll(async () => {
    database = await startTestDatabase();
  });
  beforeEach(async () => {
    await current().truncate();
  });
  afterAll(async () => {
    await database?.stop();
  });
  function current(): TestDatabase {
    if (!database) {
      throw new Error('test database not started: beforeAll failed (is Docker running?)');
    }
    return database;
  }
  return current;
}
