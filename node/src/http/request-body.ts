import type { FastifyInstance } from 'fastify';
import { HttpProblem } from './http-errors.ts';

const JSON_MEDIA_TYPE = 'application/json';

// What the body parser produced. Parsing never fails the request by itself: a route that needs a
// body decides (via requireJsonBody) after authentication, so the contract's order holds and a
// route that ignores its body (cancel) is not rejected for one.
export class JsonBody {
  readonly value: unknown;

  constructor(value: unknown) {
    this.value = value;
  }
}

export class RejectedBody {
  readonly reason: string;

  constructor(reason: string) {
    this.reason = reason;
  }
}

// Replaces Fastify's parsers (415 for unknown media types, its own JSON errors) with one that
// reports every case through the contract's MALFORMED_REQUEST.
export function registerBodyParser(app: FastifyInstance): void {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (request, rawBody, done) => {
    done(null, parseBody(request.headers['content-type'], String(rawBody)));
  });
}

// For a route that ignores its body (cancel, behavioral-contract §4.4): the body is drained unread,
// like the Go handler that never reads it, so neither the 1 MiB limit nor any buffering applies.
// A read error of a body nobody reads (e.g. the client aborts) cannot change the response.
export function registerBodyDiscarder(app: FastifyInstance): void {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', (_request, payload, done) => {
    payload.on('error', ignoreUnreadBodyError);
    payload.resume();
    done(null, undefined);
  });
}

function ignoreUnreadBodyError(): void {
  // Intentionally empty: see registerBodyDiscarder.
}

export function requireJsonBody(body: unknown): unknown {
  if (body instanceof JsonBody) {
    return body.value;
  }
  throw HttpProblem.malformedRequest(body instanceof RejectedBody ? body.reason : 'a JSON request body is required');
}

function parseBody(contentType: string | undefined, text: string): JsonBody | RejectedBody {
  if (!isJsonMediaType(contentType)) {
    return new RejectedBody(`Content-Type must be ${JSON_MEDIA_TYPE}`);
  }
  if (text === '') {
    return new RejectedBody('the request body is empty');
  }
  try {
    return new JsonBody(JSON.parse(text));
  } catch {
    return new RejectedBody('the request body is not valid JSON');
  }
}

function isJsonMediaType(contentType: string | undefined): boolean {
  const mediaType = contentType?.split(';', 1)[0]?.trim().toLowerCase();
  return mediaType === JSON_MEDIA_TYPE;
}
