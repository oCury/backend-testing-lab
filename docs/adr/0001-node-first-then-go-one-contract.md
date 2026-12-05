# ADR-0001: Build Node.js first, then reproduce the same contract in Go

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The spec requires two implementations with "equivalent behavior". Equivalence is only checkable if
the behavior is written down independently of either implementation, and only trustworthy if the
same tests can run against both.

## Decision

1. Node.js (TypeScript) is built first, milestone by milestone (M0–M5), with strict TDD.
2. [`behavioral-contract.md`](../behavioral-contract.md) is the specification both must satisfy.
   It is updated *before* code whenever a behavior changes.
3. At M6, Go is built with its own unit and integration tests (idiomatic Go, table-driven), **and**
   a language-neutral **conformance suite** (`conformance/`, black-box HTTP, pointed at a
   `BASE_URL`) runs against both servers in CI.
4. Both implementations share the same SQL migrations ([ADR-0007](0007-shared-sql-migrations.md)).

## Alternatives considered

| Option | Why not |
|---|---|
| Build both in parallel | Doubles the cost of every design mistake; the second implementation should benefit from what the first one taught. |
| Port Node code line by line to Go | Produces non-idiomatic Go (classes as structs with methods everywhere, exceptions as panics). The *behavior* is ported, not the code. |
| Trust "equivalent" without shared tests | Divergences hide in details: timestamp formatting, 404 vs 405, unknown-field handling. Only a shared black-box suite finds them. |

## Consequences

- The contract document is a living artifact; drift between it and the code is a bug.
- The conformance suite needs the test-mode hooks from [ADR-0003](0003-tenant-context-and-isolation.md)
  (test tokens, fixed clock) to be configurable the same way in both servers (env vars).
- Go-specific concerns (contexts, `errors.Is`, `-race`) are tested in Go's own suites.

## Interview answer (30 s)

"I wrote the behavior down once as a contract, built it in TypeScript with TDD, then rebuilt it in
idiomatic Go rather than translating code. A black-box HTTP conformance suite runs against both
servers, so 'same behavior' is a CI result, not a claim. Building it twice also forced me to make
implicit choices explicit, for example timestamp precision, because Go's default RFC 3339 format
drops milliseconds and JavaScript's never does."
