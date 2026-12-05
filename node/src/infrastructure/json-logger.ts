import type { Logger } from '../application/ports.ts';
import type { InfoLogger } from './logging-notifier.ts';

export interface LineSink {
  write(line: string): unknown;
}

type Level = 'info' | 'error';

// One JSON object per line: the format log collectors expect, with no logging dependency.
export class JsonLogger implements Logger, InfoLogger {
  readonly #sink: LineSink;

  constructor(sink: LineSink) {
    this.#sink = sink;
  }

  info(message: string, context: Readonly<Record<string, unknown>>): void {
    this.#write('info', message, context);
  }

  error(message: string, context: Readonly<Record<string, unknown>>): void {
    this.#write('error', message, context);
  }

  #write(level: Level, msg: string, context: Readonly<Record<string, unknown>>): void {
    const entry = { ...context, level, time: new Date().toISOString(), msg };
    this.#sink.write(`${stringify(entry)}\n`);
  }
}

// A logger must never throw: a context that cannot be serialized (cycle, BigInt) is reported instead.
function stringify(entry: { readonly level: Level; readonly time: string; readonly msg: string }): string {
  try {
    return JSON.stringify(entry, errorReplacer);
  } catch {
    return JSON.stringify({ level: entry.level, time: entry.time, msg: entry.msg, contextError: 'context not serializable' });
  }
}

function errorReplacer(_key: string, value: unknown): unknown {
  return value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;
}
