import { describe, expect, it } from 'vitest';
import { JsonLogger } from '../../../src/infrastructure/json-logger.ts';

function recordingSink() {
  const lines: string[] = [];
  return { lines, write: (line: string) => lines.push(line) };
}

describe('JsonLogger', () => {
  it('writes one JSON line per entry with level, ISO time, message and context', () => {
    const sink = recordingSink();
    const logger = new JsonLogger(sink);

    logger.info('server listening', { address: 'http://127.0.0.1:3000' });
    logger.error('something failed', { appointmentId: 'a-1' });

    expect(sink.lines).toHaveLength(2);
    expect(sink.lines.every((line) => line.endsWith('\n') && !line.slice(0, -1).includes('\n'))).toBe(true);
    const [info, error] = sink.lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(info).toEqual({
      level: 'info',
      time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown,
      msg: 'server listening',
      address: 'http://127.0.0.1:3000',
    });
    expect(error).toMatchObject({ level: 'error', msg: 'something failed', appointmentId: 'a-1' });
  });

  it('serializes an Error in the context with its name, message and stack (JSON.stringify would print {})', () => {
    const sink = recordingSink();
    const failure = new TypeError('connection refused');

    new JsonLogger(sink).error('request failed', { error: failure });

    const entry = JSON.parse(sink.lines[0] ?? '{}') as { error?: Record<string, unknown> };
    expect(entry.error).toEqual({ name: 'TypeError', message: 'connection refused', stack: failure.stack });
  });

  it('never throws: an unserializable context (a cycle) still yields one line that says so', () => {
    const sink = recordingSink();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    new JsonLogger(sink).error('request failed', { cyclic });

    expect(sink.lines).toHaveLength(1);
    expect(JSON.parse(sink.lines[0] ?? '{}')).toMatchObject({ level: 'error', msg: 'request failed', contextError: expect.any(String) as unknown });
  });
});
