import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { resolveBinary } from 'dbmate';
import type { TestProject } from 'vitest/node';
import { prepareServer, type ServerCommand, targetName } from './target.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    serverCommand: ServerCommand;
  }
}

// One throwaway PostgreSQL 16 per run, on a dynamic host port, with the shared db/migrations applied by
// dbmate exactly as `npm run db:migrate` does. No fallback: without Docker the run fails.
const POSTGRES_IMAGE = 'postgres:16-alpine';
const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations', import.meta.url));

const execFileAsync = promisify(execFile);

export async function migrate(connectionUri: string): Promise<string> {
  const url = new URL(connectionUri);
  url.searchParams.set('sslmode', 'disable'); // dbmate's driver defaults to TLS
  await execFileAsync(resolveBinary(), ['--url', url.toString(), '--migrations-dir', MIGRATIONS_DIR, '--no-dump-schema', 'migrate']);
  return url.toString();
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const target = targetName();
  const [container, serverCommand] = await Promise.all([new PostgreSqlContainer(POSTGRES_IMAGE).start(), prepareServer(target)]);
  try {
    project.provide('databaseUrl', await migrate(container.getConnectionUri()));
    project.provide('serverCommand', serverCommand);
  } catch (error) {
    await container.stop();
    throw error;
  }
  return async () => {
    await container.stop();
  };
}
