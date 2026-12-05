# Specification Analysis

> Source: [`spec/capstone-spec.md`](spec/capstone-spec.md) (kept verbatim; it is the requirements baseline).
> This document is a critical reading of that spec: what it asks for, why it is shaped that way,
> where it is ambiguous, and how each ambiguity is resolved. Every resolution points to the
> document that owns it (contract, ADR, or testing strategy).

## 1. What the project is, in one paragraph

A multi-tenant appointment scheduling API: several healthcare organizations (tenants) share one
deployment and one database, and each sees only its own appointments. The domain is deliberately
small (create, retrieve, list, cancel). The real subject is **engineering discipline under
correctness pressure**: tenant isolation, a race condition that only a database constraint can
close, honest failure semantics for side effects (notifications), and a test suite that proves each
of these against real infrastructure. The same behavioral contract is then reproduced in Go, which
turns the contract itself into a first-class artifact.

## 2. The four hard problems the spec is really about

| # | Problem | Why it is hard | Where it is solved |
|---|---|---|---|
| P1 | **Tenant isolation** | A single missing `WHERE tenant_id = ...` leaks data. Nothing in the schema stops it. | [ADR-0003](adr/0003-tenant-context-and-isolation.md), integration + E2E negative tests, mutation check |
| P2 | **Concurrent double booking** | Check-then-insert is a TOCTOU race; application code cannot close it. | [ADR-0002](adr/0002-database-constraint-as-concurrency-guard.md), partial unique index, barrier-coordinated transaction test |
| P3 | **Side effects after commit** | Database commit and email send are not atomic; one can succeed while the other fails. | [ADR-0005](adr/0005-best-effort-notification-after-commit.md), unit tests with a failing notifier |
| P4 | **Two implementations, one behavior** | "Equivalent" is meaningless unless the contract is written down precisely (status codes, error codes, timestamp format, edge cases). | [behavioral-contract.md](behavioral-contract.md), [ADR-0001](adr/0001-node-first-then-go-one-contract.md) |

Everything else (layering, ports, test doubles, CI) exists to make these four problems testable.

## 3. What the spec gets right (and why)

1. **Constraint over code for invariants.** The partial unique index
   `(tenant_id, doctor_id, scheduled_at) WHERE status = 'scheduled'` is the only mechanism that
   holds under concurrency. It also *releases* a slot on cancellation without deleting history,
   because cancelled rows fall outside the index predicate.
2. **The spec admits the index's limits.** It does not prevent overlapping *ranges* and does not
   enforce tenant isolation. Naming the limits of your own mechanism is what separates a design
   from a guess.
3. **Real PostgreSQL in integration tests, no silent in-memory substitution.** The behaviors that
   matter (SQLSTATE 23505, partial-index semantics, lock waits, `TIMESTAMPTZ` round-trips) do not
   exist in an in-memory fake.
4. **Injected clock.** "Strictly later than now" is untestable against a real clock at the boundary
   (`now` vs `now + 1 ms`). A fixed clock makes the boundary deterministic.
5. **Same 404 for "missing" and "belongs to another tenant".** A different status (403) would
   confirm the resource exists, which is itself a leak (resource enumeration).
6. **No fabricated evidence.** Red/Green/Refactor logs, performance numbers and CI results must be
   real. This is the property that makes the project defensible in an interview.

## 4. Gaps and ambiguities, with resolutions

Each gap is something two competent engineers could implement differently. In a two-language
project, every such gap becomes a behavioral divergence between Node and Go unless it is decided
once and written down.

| ID | Gap in the spec | Risk if left open | Resolution | Status |
|---|---|---|---|---|
| G1 | **Slot granularity is undefined.** The spec assumes "predefined, non-overlapping slots" but nothing enforces it. | `14:00:00.000` and `14:00:00.001` are different keys for the unique index, so a doctor could be double-booked one millisecond apart. The core invariant becomes cosmetic. | Enforce alignment to a fixed slot grid (proposed: 15 minutes, zero seconds/ms). Non-aligned → `400 SCHEDULED_AT_NOT_ALIGNED`. | **Proposed, awaiting review** ([ADR-0008](adr/0008-timestamp-and-slot-contract.md)) |
| G2 | **Timestamp precision differs per runtime.** JS `Date` = ms, PostgreSQL = µs, Go `time.Time` = ns. | Same input stored/echoed differently by each implementation. | Contract precision is milliseconds; with G1's grid, sub-second values never occur. Output format fixed to `YYYY-MM-DDTHH:mm:ss.sssZ`. | Decided ([ADR-0008](adr/0008-timestamp-and-slot-contract.md)) |
| G3 | **No status code for missing/invalid tenant identity.** The error contract lists 400/404/409/500 only. | Each implementation picks its own (400? 403? 500?). | `401 UNAUTHENTICATED` when the trusted auth adapter cannot resolve a tenant. | Decided ([ADR-0003](adr/0003-tenant-context-and-isolation.md)) |
| G4 | **Does the first cancellation notify anyone?** BR5 says repeated cancellation sends "no *additional* notifications", which implies the first one does. | Ambiguous idempotency property. | First successful `scheduled → cancelled` transition requests one cancellation notice (best-effort); repeats request none. | **Proposed, awaiting review** ([ADR-0004](adr/0004-idempotent-cancellation.md)) |
| G5 | **Concurrent cancellations.** Two requests can both load `scheduled` and both "cancel". | Two cancellation notices; idempotency broken under load. | Conditional update `... SET status = 'cancelled' WHERE ... AND status = 'scheduled'`; the row count decides who performed the transition. | Decided ([ADR-0004](adr/0004-idempotent-cancellation.md)) |
| G6 | **What does the doctor schedule list contain?** All statuses, or only active ones? | Cancelled + rebooked slot would show twice. | Only `scheduled` appointments, ordered by `scheduled_at ASC`. | Decided ([behavioral-contract.md](behavioral-contract.md)) |
| G7 | **List endpoint is unbounded.** | Large result sets; violates "no query without a limit". | MVP: documented limitation (synthetic data only). Evolution: required `from`/`to` window + keyset pagination. | Deferred, documented |
| G8 | **Which unique violation is a slot conflict?** | A primary-key collision mapped to 409 would hide a real bug. | Map SQLSTATE `23505` **only** when the constraint name is `unique_active_appointment`; anything else is `500`. | Decided ([ADR-0010](adr/0010-error-contract-and-envelope.md)) |
| G9 | **Malformed UUID in a path parameter.** | Passed to PostgreSQL it raises `22P02` and becomes a 500. | Validate at the HTTP boundary → `400 VALIDATION_FAILED`. | Decided |
| G10 | **Unknown JSON fields, wrong content type, empty body.** | Node and Go frameworks disagree by default (Fastify returns 415, Go decoders ignore unknown fields). | Strict: unknown fields rejected; non-JSON or unparseable body → `400 MALFORMED_REQUEST`. | Decided ([ADR-0010](adr/0010-error-contract-and-envelope.md)) |
| G11 | **Migrations live in two places** (`node/migrations`, `go/migrations`) in the suggested layout. | Schema drift between implementations: they would no longer be tested against the same database. | One root `db/migrations/` directory of plain SQL, applied by both stacks. | Decided; tool choice verified at M3 ([ADR-0007](adr/0007-shared-sql-migrations.md)) |
| G12 | **No way to reach `completed`.** No endpoint performs that transition. | Untestable rule ("completed cannot be cancelled") at the API level. | `completed` is reachable only through the domain entity (unit tests) and direct fixtures (integration/E2E). Completing appointments is out of scope. | Decided |
| G13 | **Doctor/patient membership is not validated.** | A tenant could book a doctor ID that belongs to another tenant. | Explicit MVP limitation (IDs are synthetic fixtures). Evolution: `doctors`/`patients` tables with composite FKs `(tenant_id, id)`. | Documented limitation |
| G14 | **Who generates appointment IDs?** | Client-supplied IDs allow collisions and enumeration games. | Server-generated UUIDv4. | Decided |
| G15 | **Routing edge cases** (unknown route, wrong HTTP method). | Go 1.22 `ServeMux` returns 405, Fastify returns 404. | Declared **outside** the behavioral contract; not asserted by conformance tests. | Decided |
| G16 | **Response shape is unspecified.** | Divergent JSON bodies. | Uniform envelope `{ success, data, error }` (also a standing project rule). | Decided ([ADR-0010](adr/0010-error-contract-and-envelope.md)) |
| G17 | **How does a black-box E2E freeze the clock?** | Spec wants a frozen clock but E2E runs the real server. | Test mode only: `APP_ENV=test` enables `FIXED_NOW` and the test auth adapter; the server refuses to start with them otherwise. | Decided ([ADR-0003](adr/0003-tenant-context-and-isolation.md)) |

## 5. Scope boundaries (restated so nobody re-litigates them)

In scope: create, get by ID, list a doctor's active schedule, cancel; tenant isolation;
concurrency safety; best-effort confirmation; Node then Go; CI; performance measurement.

Out of scope (per spec): variable-length overlap detection, real authentication providers, real
email delivery, billing, UI, production deployment. Each has a documented evolution path in the
[interview guide](interview-guide.md) because "how would this evolve?" is a standard question.

## 6. Risks to the project itself

| Risk | Mitigation |
|---|---|
| Building everything at once and back-filling tests (the spec explicitly forbids it). | Milestone gates in [roadmap.md](roadmap.md); one behavior per RED/GREEN/REFACTOR cycle; real entries in [tdd-log.md](tdd-log.md). |
| The in-memory fake drifts from PostgreSQL behavior, so unit tests pass for a system that does not exist. | One repository **contract test suite** runs against both the fake and the PostgreSQL adapter ([testing-strategy.md §4](testing-strategy.md)). |
| The concurrency test passes by luck (the two inserts never actually overlap). | A second, barrier-coordinated test holds transaction A open and proves B is blocked on A before A commits ([testing-strategy.md §6](testing-strategy.md)). |
| Go version "looks" equivalent but differs in details (timestamps, error bodies). | Shared black-box conformance suite run against both servers ([ADR-0001](adr/0001-node-first-then-go-one-contract.md)). |
| Integration tests touch the developer's real PostgreSQL. | Testcontainers only, dynamic ports, connection string never read from a shared env var in tests. |

## 7. Environment findings (2026-12-05, this machine)

| Prerequisite | Found at analysis time | Action before the milestone that needs it | State at M7 (end of build) |
|---|---|---|---|
| Node.js | v26.13.0, npm 11.20.0 | OK (Node 26 is the active LTS line). Pin in `.nvmrc` and CI at M0. | Pinned: `node/.nvmrc` = 26; CI reads it (`setup-node` `node-version-file`). |
| Docker | OrbStack installed, **daemon not running** | Start OrbStack before M3 (integration tests). Tests must fail loudly, never fall back to in-memory. | OrbStack running (server 29.8.2, linux/arm64); every container suite uses Testcontainers on dynamic ports. |
| Go | **Not installed** | `brew install go` before M6. | Go 1.27.4 (Homebrew); `go.mod` says `go 1.27`; CI reads it (`setup-go` `go-version-file`). |
| golangci-lint | not checked | Needed at M6. | 2.15.0 (Homebrew); CI pins v2.15.0 (its release binary is built with go1.27.0). |
| actionlint, shellcheck | not checked | Needed at M7. | actionlint 1.7.12, shellcheck 0.12.0 (Homebrew). |
| psql | 16.15 (Homebrew) | Optional, useful for manual inspection only. Tests never use the local server. | Unchanged; never used by tests. |
| k6 | not checked | Needed at M8. | v2.4.0 installed; used at M8 (`perf/run.sh`, [performance](performance.md)). |

Not available to the autonomous build: `git push` and GitHub repository creation, so the first remote
GitHub Actions run waits for the author ([verification](verification.md)).
