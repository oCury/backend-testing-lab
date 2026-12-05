import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const MAIN_SCRIPT = fileURLToPath(new URL('../../../src/http/main.ts', import.meta.url));
const OUTPUT_DEADLINE_MS = 10_000;

export interface ServerProcess {
  readonly child: ChildProcess;
  stdout(): string;
  stderr(): string;
  // Resolves with the first stdout JSON line whose `msg` equals `message`.
  waitForLog(message: string): Promise<Record<string, unknown>>;
  exited(): Promise<number | null>;
}

// Runs `node src/http/main.ts` exactly as `npm start` does, with ONLY the given environment
// (plus PATH), so nothing from the developer's shell leaks into the test.
export function spawnServer(env: Readonly<Record<string, string>>): ServerProcess {
  const child = spawn(process.execPath, [MAIN_SCRIPT], { env: { PATH: process.env.PATH ?? '', ...env } });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
  const exit = once(child, 'exit').then(([code]) => code as number | null);
  return {
    child,
    stdout: () => out,
    stderr: () => err,
    exited: () => exit,
    waitForLog: (message) => waitForLog(() => out, message, exit),
  };
}

async function waitForLog(read: () => string, message: string, exit: Promise<number | null>): Promise<Record<string, unknown>> {
  const deadline = Date.now() + OUTPUT_DEADLINE_MS;
  const state = { hasExited: false };
  void exit.then(() => (state.hasExited = true));
  for (;;) {
    const found = jsonLines(read()).find((line) => line.msg === message);
    if (found) {
      return found;
    }
    if (state.hasExited || Date.now() > deadline) {
      throw new Error(`server process did not log "${message}"; stdout so far:\n${read()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export function jsonLines(text: string): Record<string, unknown>[] {
  return text
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
