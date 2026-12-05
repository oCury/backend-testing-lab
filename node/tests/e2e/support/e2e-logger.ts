import type { Logger } from '../../../src/application/ports.ts';
import type { InfoLogger } from '../../../src/infrastructure/logging-notifier.ts';

export interface E2eLogEntry {
  readonly level: 'info' | 'error';
  readonly message: string;
  readonly context: Readonly<Record<string, unknown>>;
}

// Captures what the server logs, so E2E tests can assert that details went to the log, not the client.
export class E2eLogger implements Logger, InfoLogger {
  #entries: readonly E2eLogEntry[] = [];

  get entries(): readonly E2eLogEntry[] {
    return this.#entries;
  }

  info(message: string, context: Readonly<Record<string, unknown>>): void {
    this.#entries = [...this.#entries, { level: 'info', message, context }];
  }

  error(message: string, context: Readonly<Record<string, unknown>>): void {
    this.#entries = [...this.#entries, { level: 'error', message, context }];
  }
}
