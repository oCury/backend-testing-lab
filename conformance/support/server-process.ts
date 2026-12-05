import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { ServerCommand } from './target.ts';

const OUTPUT_DEADLINE_MS = 10_000;
const POLL_INTERVAL_MS = 20;

export type LogLine = Readonly<Record<string, unknown>>;

export interface ServerProcess {
  readonly child: ChildProcess;
  stdout(): string;
  stderr(): string;
  // Every complete JSON line printed on stdout so far, in order.
  logLines(): LogLine[];
  // Resolves with the first stdout JSON line that matches; rejects at the deadline or on exit.
  waitForLog(matches: (line: LogLine) => boolean, description: string): Promise<LogLine>;
  exited(): Promise<number | null>;
}

// Starts the server under test with ONLY the given environment (plus PATH), so nothing from the
// developer's shell leaks in.
export function spawnServer(server: ServerCommand, env: Readonly<Record<string, string>>): ServerProcess {
  const child = spawn(server.command, [...server.args], { env: { PATH: process.env.PATH ?? '', ...env } });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
  const exit = once(child, 'exit').then(([code]) => code as number | null);
  const state = { hasExited: false };
  void exit.then(() => (state.hasExited = true));
  const logLines = (): LogLine[] => jsonLines(out);
  return {
    child,
    stdout: () => out,
    stderr: () => err,
    logLines,
    exited: () => exit,
    waitForLog: async (matches, description) => {
      const deadline = Date.now() + OUTPUT_DEADLINE_MS;
      for (;;) {
        const found = logLines().find(matches);
        if (found) {
          return found;
        }
        if (state.hasExited || Date.now() > deadline) {
          throw new Error(`the ${server.target} server did not log ${description}; stdout:\n${out}\nstderr:\n${err}`);
        }
        await delay(POLL_INTERVAL_MS);
      }
    },
  };
}

// Only complete lines: a line still being written has no trailing newline yet.
function jsonLines(text: string): LogLine[] {
  return text
    .split('\n')
    .slice(0, -1)
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as LogLine);
}

export function hasMessage(message: string): (line: LogLine) => boolean {
  return (line) => line.msg === message;
}

export function listeningPort(line: LogLine): number {
  const port = line.port;
  if (typeof port !== 'number' || port <= 0) {
    throw new Error(`the "server listening" line has no port: ${JSON.stringify(line)}`);
  }
  return port;
}
