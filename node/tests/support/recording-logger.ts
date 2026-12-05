import type { Logger } from '../../src/application/ports.ts';

export interface LogEntry {
  readonly level: 'error';
  readonly message: string;
  readonly context: Readonly<Record<string, unknown>>;
}

export class RecordingLogger implements Logger {
  #entries: readonly LogEntry[] = [];

  get entries(): readonly LogEntry[] {
    return this.#entries;
  }

  error(message: string, context: Readonly<Record<string, unknown>>): void {
    this.#entries = [...this.#entries, { level: 'error', message, context }];
  }
}
