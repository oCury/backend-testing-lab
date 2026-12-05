import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// The server under test, chosen with TARGET=node|go. Both are started the way an operator would:
// Node runs src/http/main.ts (npm start), Go runs the binary built from ./cmd/api.
export type TargetName = 'node' | 'go';

export interface ServerCommand {
  readonly target: TargetName;
  readonly command: string;
  readonly args: readonly string[];
}

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const NODE_PROJECT = join(REPOSITORY_ROOT, 'node');
const GO_MODULE = join(REPOSITORY_ROOT, 'go');

const execFileAsync = promisify(execFile);

export function targetName(): TargetName {
  const target = process.env.TARGET;
  if (target !== 'node' && target !== 'go') {
    throw new Error(`TARGET must be "node" or "go" (got ${JSON.stringify(target)}); use npm run conformance:node or conformance:go`);
  }
  return target;
}

// Prepares the chosen server once per run and returns how to start it. Fails loudly: no fallback.
export async function prepareServer(target: TargetName): Promise<ServerCommand> {
  return target === 'node' ? prepareNode() : prepareGo();
}

function prepareNode(): ServerCommand {
  if (!existsSync(join(NODE_PROJECT, 'node_modules'))) {
    throw new Error(`${NODE_PROJECT}/node_modules is missing: run "npm ci" in node/ first`);
  }
  return { target: 'node', command: process.execPath, args: [join(NODE_PROJECT, 'src/http/main.ts')] };
}

async function prepareGo(): Promise<ServerCommand> {
  const binary = join(await mkdtemp(join(tmpdir(), 'conformance-go-')), 'api');
  await execFileAsync('go', ['build', '-o', binary, './cmd/api'], { cwd: GO_MODULE });
  return { target: 'go', command: binary, args: [] };
}
