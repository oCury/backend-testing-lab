# ADR-0009: Fastify for Node.js, standard library `net/http` for Go

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The spec allows Express or Fastify for Node and requires `net/http` for Go. The HTTP layer is thin:
four routes, input validation, an auth adapter, error mapping.

## Decision

**Node: Fastify (v5).**
- `app.inject()` runs requests in-process without opening a socket: fast HTTP component tests
  with no extra dependency (the spec's "framework injection" option).
- First-class TypeScript types, async handlers whose rejections reach a central error handler.
- Input validation with `zod` (`.strict()` to reject unknown fields) inside the handlers, mapped to
  the contract's error codes. Fastify's built-in JSON-schema validation is not used, to keep one
  validation style and full control of error bodies.

**Go: `net/http` with Go 1.22+ routing patterns** (`mux.HandleFunc("POST /appointments/{id}/cancel", ...)`,
`r.PathValue("id")`). No router dependency is needed for four routes.

## Alternatives considered

| Option | Verdict |
|---|---|
| Express 5 | Fine, but needs Supertest for in-process tests and has no built-in typed request handling. No advantage here. |
| Fastify JSON-schema validation (Ajv) | Fast and declarative, but error shapes must be re-mapped and types require a type provider. `zod` keeps parsing and typing in one place. |
| Go routers (chi, gin, echo) | Valuable for middleware ecosystems and many routes; standard library is enough and is what the spec asks for. |

## Consequences

- Framework defaults that differ (Fastify returns 415 for an unsupported content type, Go's mux
  returns 405 for a wrong method) must be normalized where the contract defines behavior, and are
  declared out of contract where it doesn't ([behavioral-contract.md §8](../behavioral-contract.md)).
- Node, as built in M5: Fastify's content-type parsers are replaced by one catch-all parser that never
  fails the request (its 415 and its JSON errors would otherwise bypass the contract); the create
  handler decides `MALFORMED_REQUEST` after authentication, and cancel ignores its body. Fastify's
  `FST_ERR_CTP_*` errors (e.g. body over the 1 MiB `bodyLimit`) map to `MALFORMED_REQUEST`.
  `maxParamLength` is raised from 100 to 16 384, so a long malformed id gets `VALIDATION_FAILED`
  instead of Fastify's 414. Authentication is an `onRequest` hook (it runs before body parsing).

## Interview answer (30 s)

"Fastify because `inject()` lets me test the HTTP layer in-process with no socket and no extra
library, and its async error handling centralizes error mapping. In Go, the 1.22 standard-library
mux supports methods and path parameters, so four routes didn't justify a router dependency."
