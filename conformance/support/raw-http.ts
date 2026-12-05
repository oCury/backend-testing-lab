import { once } from 'node:events';
import { connect, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const HOST = '127.0.0.1';
const POLL_INTERVAL_MS = 20;
const REFUSAL_DEADLINE_MS = 10_000;

// A POST whose body is sent in two parts, so the request stays in flight between them: the server has
// read the headers and waits for the rest of the body (contract §1.1, "finish in-flight requests").
export interface SplitRequest {
  readonly socket: Socket;
  // Sends the rest of the body and resolves with the raw HTTP response once the server closes.
  finish(): Promise<string>;
}

export async function startSplitPost(port: number, path: string, headers: Readonly<Record<string, string>>, body: string): Promise<SplitRequest> {
  const socket = connect(port, HOST);
  await once(socket, 'connect');
  let response = '';
  socket.on('data', (chunk: Buffer) => (response += chunk.toString()));
  const closed = once(socket, 'close');
  const half = Math.floor(body.length / 2);
  const head = [
    `POST ${path} HTTP/1.1`,
    `Host: ${HOST}:${String(port)}`,
    // One request per connection: after the response the server closes the socket.
    'Connection: close',
    `Content-Length: ${String(Buffer.byteLength(body))}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
  ].join('\r\n');
  socket.write(`${head}\r\n\r\n${body.slice(0, half)}`);
  return {
    socket,
    // write, not end: a half-closed client may cancel the request on some servers (Go cancels its context).
    finish: async () => {
      socket.write(body.slice(half));
      await closed;
      return response;
    },
  };
}

// Resolves once a new TCP connection to the port is refused: the server stopped accepting.
export async function waitUntilRefused(port: number): Promise<void> {
  const deadline = Date.now() + REFUSAL_DEADLINE_MS;
  while (Date.now() < deadline) {
    if (await isRefused(port)) {
      return;
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error(`port ${String(port)} still accepts connections ${String(REFUSAL_DEADLINE_MS)} ms after the signal`);
}

async function isRefused(port: number): Promise<boolean> {
  const socket = connect(port, HOST);
  try {
    await once(socket, 'connect');
    return false;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ECONNREFUSED') {
      return true;
    }
    throw error;
  } finally {
    socket.destroy();
  }
}
