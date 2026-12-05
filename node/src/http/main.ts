// Process entry point: `npm start` runs this file directly (Node 26 strips the types; no build step).
import { JsonLogger } from '../infrastructure/json-logger.ts';
import { type AppConfig, ConfigError, loadConfig } from './config.ts';
import { type RunningServer, startServer } from './server.ts';

const EXIT_FAILURE = 1;
const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

const logger = new JsonLogger(process.stdout);

async function main(): Promise<void> {
  const config = readConfig();
  if (config === null) {
    process.exitCode = EXIT_FAILURE;
    return;
  }
  const server = await startServer(config, { logger });
  logger.info('server listening', { port: server.port, appEnv: config.appEnv });
  for (const signal of SHUTDOWN_SIGNALS) {
    process.once(signal, () => void shutdown(server, signal));
  }
}

// A configuration error is the operator's to fix: one plain line on stderr, no stack trace.
function readConfig(): AppConfig | null {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`configuration error: ${error.message}\n`);
      return null;
    }
    throw error;
  }
}

// Stop accepting connections, let in-flight requests finish, then close the pool (server.ts onClose).
async function shutdown(server: RunningServer, signal: string): Promise<void> {
  try {
    await server.close();
    logger.info('server stopped', { signal });
  } catch (error) {
    logger.error('shutdown failed', { signal, error });
    process.exitCode = EXIT_FAILURE;
  }
}

main().catch((error: unknown) => {
  logger.error('server failed to start', { error });
  process.exitCode = EXIT_FAILURE;
});
