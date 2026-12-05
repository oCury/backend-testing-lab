# ADR-0010: Stable error codes, a uniform response envelope, and narrow error mapping

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The spec asks for 400/404/409/500, stable machine-readable codes, and no raw SQL or sensitive data
in errors. Two implementations must produce the same codes for the same inputs.

## Decision

1. **Envelope:** `{ "success": bool, "data": T | null, "error": { "code", "message" } | null }` on
   every response (project-wide API convention).
2. **Catalogue:** the error codes in [behavioral-contract.md §5](../behavioral-contract.md) are the
   complete list. Adding a code is a contract change.
3. **Layered translation:**
   - Infrastructure translates driver errors into **domain** errors, narrowly: SQLSTATE `23505`
     **and** constraint `unique_active_appointment` → `SlotUnavailableError`. Everything else is
     rethrown untouched.
   - The HTTP layer maps domain errors to status + code in **one** table. Unknown errors → `500
     INTERNAL_ERROR` with a generic message; full details logged server-side with request context.
4. **Validation order** is fixed (auth → parse → schema → domain → persistence) so both
   implementations agree on which code wins when an input is wrong in several ways.

## Alternatives considered

| Option | Verdict |
|---|---|
| RFC 9457 Problem Details (`application/problem+json`) | A good standard and a reasonable alternative; the envelope was chosen for consistency with the author's other APIs. Either is defensible; consistency is the real requirement. |
| Map every `23505` to 409 | Hides bugs (primary-key collision, a future unique constraint) behind a friendly message. |
| Return driver messages to the client | Leaks schema and constraint names; spec forbids it. |
| HTTP status only, no codes | Two different 409s (slot vs transition) and three different 400s would be indistinguishable to clients. |

## Consequences

- Clients branch on `error.code`, never on `message`; tests do the same.
- The envelope duplicates information already in the status code (`success`). Accepted for
  uniformity.

## Interview answer (30 s)

"Errors are translated at each boundary, narrowly. The repository turns only the one constraint
violation that means 'slot taken' into a domain error; anything else stays an unexpected error and
becomes a generic 500, logged in detail server-side. The HTTP layer has one mapping table from
domain errors to status and stable codes, so clients branch on codes, never on messages, and both
implementations can be tested against the same catalogue."
