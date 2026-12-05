# Testing Strategy

> Principle: **test each behavior at the cheapest level that can actually observe it.**
> A rule that lives in the domain is unit-tested. A rule that lives in a PostgreSQL constraint can
> only be integration-tested, because a fake cannot prove what PostgreSQL does.

## 1. The levels

| Level | What is real | What is substituted | Speed | Owns |
|---|---|---|---|---|
| **Unit** | Domain + application service | Repository (in-memory fake), notifier (mock), clock (fixed) | ms, no Docker | BR1, BR2, BR5 (transitions), BR8, BR9, slot grid, ordering of side effects |
| **Repository contract** | The repository *interface's* promises | Runs twice: once on the fake, once on PostgreSQL | ms + seconds | That the fake behaves like the real adapter |
| **Integration** | PostgreSQL 16 in a container, real migrations, real driver | Nothing in the persistence path | seconds | BR3, BR4, BR6, BR7 (storage), FR07 ordering, 23505 mapping, concurrency |
| **HTTP component** (Node `tests/unit/http/`, runs in the `unit` project; Go `internal/httpapi`, `httptest.NewRecorder`) | Routing, validation, auth adapter, error mapping, service | Repository fake, notifier mock, fixed clock | ms | Status codes, error codes, envelope, validation order |
| **E2E** | Real server process/listener, real repository, real PostgreSQL container | Email (recording/logging adapter), clock (fixed via test mode), auth (test token adapter) | seconds | FR09 workflows, BR7 at the public boundary, concurrent HTTP booking |
| **Conformance** (`conformance/`, M6b) | Black-box HTTP against *either* server process (`TARGET=node\|go`), one shared PostgreSQL 16 container | Clock and identity via test mode; email observed through the logging notifier's stdout lines | seconds | Node and Go satisfy the same contract (§7.1) |
| **Performance** (M8) | Full stack | Synthetic data | minutes | FR10: measured, not asserted |

## 2. Test doubles: use the right word for the right thing

Interviewers do ask this. The spec uses all four deliberately.

| Double | Definition | Used here for | Why that one |
|---|---|---|---|
| **Fake** | A working, simplified implementation | `InMemoryAppointmentRepository` | The service needs a repository that *behaves* (stores, finds, rejects duplicates). Asserting on state is more robust than asserting on calls. |
| **Stub** | Returns canned answers, no logic | A repository that always throws, a fixed clock | To force a specific branch (e.g., "repository fails"). |
| **Mock** | Records interactions so the test can assert on them | `RecordingNotifier` | "Requested exactly once, after persistence" is an *interaction*; the only way to observe it is to record it. |
| **Spy** | A real object whose calls are also recorded | Rarely needed | — |

Rule of thumb: **assert on state when you can, on interactions only when the interaction *is* the
behavior.** Notifications are the textbook case of the second.

## 3. Unit tests (checklist from spec §8.1, mapped)

| Spec item | Test idea |
|---|---|
| Create a valid future appointment | fixed clock `2030-01-15T13:00Z`, schedule `14:00Z` → fake contains it, status `scheduled` |
| Reject past and exact-now | clock = `14:00:00.000Z`, schedule `14:00Z` → `ScheduledAtNotInFuture`; schedule `13:45Z` → same |
| First valid future time at supported precision | with the slot grid: clock `13:59:59.999Z` → `14:00Z` accepted. Without the grid: clock `T`, schedule `T + 1 ms` accepted |
| Created with scheduled status | covered above; separate test only if it adds clarity |
| Reject invalid transitions | entity: `completed.cancel()` → `InvalidStateTransition` |
| Cancel + repeated cancel | entity and service level; repeated cancel returns success, notifier call count unchanged |
| Notification once after persistence | recording notifier: one call, and the fake already contains the row at call time (assert inside the mock) |
| No notification after repository failure | stub repo throws `SlotUnavailable` → notifier calls = 0, error propagated |
| Notification failure outcome | notifier throws → service returns the appointment, fake contains it, logger received one error entry |

**Ordering assertion trick:** to prove "after persistence", the recording notifier receives a
reference to the fake and asserts `fake.has(id)` *at the moment it is called*. Checking call order
after the fact would also pass for "notify, then save".

## 4. Repository contract tests: keeping the fake honest

The risk with fakes is that unit tests pass against a repository that does not exist. Mitigation:
write **one** suite of repository tests as a function of a factory, and run it against both
implementations.

```ts
// tests/contract/appointment-repository.contract.ts
export function appointmentRepositoryContract(makeRepo: () => Promise<Repo>) {
  it('rejects a second active appointment for the same tenant, doctor and slot', ...)
  it('allows the same slot for a different tenant', ...)
  it('returns null for another tenant’s appointment', ...)
  it('releases the slot after cancellation', ...)
  ...
}
// tests/unit/application/in-memory-appointment-repository.test.ts -> appointmentRepositoryContract('in-memory fake', ...)
// tests/integration/postgres-appointment-repository.test.ts       -> appointmentRepositoryContract('postgres', ...)  (M3)
```

If the fake passes and PostgreSQL fails (or vice versa), the fake is lying and must be fixed.
Go does the same with `apptest.RunRepositoryContract(t *testing.T, newRepository func(t *testing.T) application.AppointmentRepository)`
(`go/internal/application/apptest/contract.go`): `TestInMemoryRepository_SatisfiesTheRepositoryContract` runs it in the unit
build, `TestRepository_SatisfiesTheRepositoryContract` (`-tags=integration`) on PostgreSQL. The same 16 tests, compared with `==`
on `Appointment` values (the domain keeps instants in UTC, so equal values compare equal).

Behaviors that are PostgreSQL-only (lock waits, SQLSTATE, `TIMESTAMPTZ` round-trip, constraint
names) stay in the integration suite only.

## 5. Integration tests with real PostgreSQL

### Container lifecycle

1. Start `postgres:16-alpine` once per test file (Node: `beforeAll`; Go: `TestMain` per package). Go: `TestMain`
   in `go/internal/infrastructure/postgres` starts it with `pgtest.Start` and exits 1 with a message when Docker is unavailable;
   each test gets its own `pgxpool` on a `TRUNCATE`d table, closed in `t.Cleanup` (so before `TestMain` terminates the
   container). Tests that change the schema use `pgtest.StartForTest(t)`, which registers `Terminate` before `pool.Close`.
2. Testcontainers waits for readiness via a log/wait strategy, **not** a fixed `sleep`.
3. Read the **dynamic** connection URI from the container (random host port; never 5432).
4. Apply the real migrations from `db/migrations` (same files as development).
5. Between tests: `TRUNCATE appointments` (serial tests). Parallel tests would need a schema or
   database per test instead.
6. Teardown order: **close the pool first, then stop the container**, also on failure paths
   (Node: `afterAll` with `try/finally`; Go: `t.Cleanup` registered in the right order — cleanups
   run LIFO, so register `container.Terminate` before `pool.Close`).
7. Go: cleanup uses a **fresh** `context.Background()` with timeout, because the test's context
   may already be cancelled when cleanup runs.

### Checklist (spec §8.2, mapped)

| Item | Assertion |
|---|---|
| Create and retrieve | round-trip equality, including `scheduled_at` to the millisecond |
| Unknown ID | `null` (Node) / `found == false` with a nil error (Go) |
| Duplicate active slot | adapter throws `SlotUnavailableError`; underlying error is `23505` on `unique_active_appointment` |
| Only that constraint maps to conflict | insert a duplicate **primary key** with a different slot → not `SlotUnavailableError` |
| Same slot, other tenant / other doctor | both succeed |
| Cross-tenant read, list, cancel | tenant B gets `null` / empty list / `not_found`; tenant A's row is byte-identical afterwards |
| Cancel releases slot | cancel, rebook same slot → new ID; both rows exist; one `scheduled` |
| Ordering and filtering | insert out of order across two doctors and two tenants; list returns only the right ones, ascending |
| Rollback | see §6.2: transaction A rolls back → transaction B's insert succeeds |
| Concurrency | see §6 |
| Pools closed before containers | enforced by teardown order; a leaked pool shows up as a hanging test run |

## 6. The concurrency tests

### 6.1 The naive test (spec example) and its weakness

Firing two `create` calls with `Promise.allSettled` or two goroutines **launches** concurrent work,
but does not guarantee the two transactions overlap inside PostgreSQL. On a fast machine the first
insert may commit before the second starts, and the test still passes, proving only the
non-concurrent duplicate rule. It is worth keeping (it is cheap and exercises the pool), but it is
not evidence of concurrency safety by itself.

### 6.2 The rigorous test: barrier-coordinated transactions

Force the dangerous interleaving deterministically:

```text
conn A: BEGIN; INSERT slot S (id a)          -- holds an uncommitted index entry
conn B: BEGIN; INSERT slot S (id b)          -- must BLOCK, waiting on A's transaction
test:   poll pg_stat_activity until B's backend shows wait_event_type = 'Lock'
        (bounded: e.g. 5 s, fail otherwise)
conn A: COMMIT
conn B: receives 23505 on unique_active_appointment -> SlotUnavailableError
final:  exactly one 'scheduled' row for (tenant, doctor, S), and it is id a
```

Second variant: **A rolls back** instead of committing → B's insert proceeds and B wins. This is
the "rollback where applicable" item and it proves the index entry of an aborted transaction does
not block the slot.

Why B blocks: when a unique index already contains a conflicting entry from a transaction that is
still in progress, PostgreSQL cannot yet know whether it will commit, so the second inserter waits
for that transaction to finish, then either raises the violation (A committed) or proceeds (A
rolled back). This is the database doing exactly the serialization our application code could not.

Bounded waits: set `lock_timeout` / `statement_timeout` on the test connections and wrap the
polling in a deadline, so a regression fails fast instead of hanging CI.

To run this through the **real repository code** (not hand-written SQL), the PostgreSQL adapter
accepts a queryable (`Pool` or a checked-out `PoolClient` / `pgx.Tx`). The test checks out two
clients, opens the transactions itself, and builds one repository per client.

Node (M4): `node/tests/integration/concurrency.test.ts` with helpers in
`node/tests/integration/support/transactions.ts` (`beginSession`, `waitUntilBlockedOnLock`, `settle`).
A third variant does the same for **cancel**: A cancels without committing. B's cancel blocks on the row lock.
After A commits, B re-checks `status = 'scheduled'`, matches nothing and reports `already_cancelled`. This is the
mechanism behind "exactly one cancellation notice".

### 6.3 At the HTTP boundary (E2E)

N concurrent `POST /appointments` for the same slot → exactly one `201`, N−1 `409
SLOT_UNAVAILABLE`, one row. This is the user-visible guarantee; §6.2 is the mechanism proof.

## 7. E2E: what the boundary covers, honestly

Node implementation (M5): `node/tests/e2e/`, run with `npm run test:e2e` (Docker required).

Real:
- The composition root (`startServer` in `src/http/server.ts`) built from an environment that goes
  through the same `loadConfig` as production, listening on `0.0.0.0` with `PORT=0` (ephemeral port).
  Requests are real HTTP over TCP (`fetch` to `127.0.0.1:<port>`).
- Routing, body parsing, validation, the auth adapter, error mapping, the service, the PostgreSQL
  adapter and its pool, and PostgreSQL 16 (`postgres:16-alpine` via Testcontainers, dynamic port).
- The schema, created by the real dbmate binary from `db/migrations`.
- `server-process.test.ts` also starts the real entry point (`node src/http/main.ts`, exactly what
  `npm start` runs) as a separate OS process: startup refusal, the JSON logs (including the logging
  notifier), and graceful shutdown on `SIGTERM`.

Still substituted (and therefore **not** covered by E2E):
- **Email delivery** → a recording notifier injected into the composition root (the process test
  uses the real logging notifier, which only logs). No SMTP, no provider API, no delivery guarantees,
  no retries.
- **Identity** → the static test-token adapter (`TEST_AUTH_TOKENS`). Real token verification, expiry
  and authorization are out of scope; outside test mode every request is 401.
- **Time** → the fixed clock (`FIXED_NOW=2030-01-15T13:00:00Z`), only possible because `APP_ENV=test`.
- **Logs** → in-process tests inject a recording logger instead of stdout so they can assert that
  details reach the log and not the client.
- **Deployment shape** → one process, one database, no TLS, no proxy or load balancer, a fresh
  database per test file. Pool exhaustion, slow networks and multi-instance races are not exercised
  (concurrent requests hit one process; the database constraint is what makes multi-instance safe,
  and that is proven at integration level, §6).

What E2E adds over the HTTP component tests: the real wiring (a mutation that ignores `FIXED_NOW`
in the composition root fails only here), real SQL behind the status codes (10 concurrent POSTs →
one 201, nine 409, one row), tenant isolation through the public API, and failure of the real
database under a running server (500 without driver details, the process keeps serving).

Anyone reading "E2E passed" must read this list next to it.

Go implementation (M6b): `go/internal/server/*_integration_test.go`, run with
`go test -count=1 -tags=integration ./...`. Same boundary and the same list of tests as Node: the real
composition root (`server.Compose`) behind `httptest.NewServer`, the real pgx repository and pool, the
real migrations (dbmate's Go library), a recording notifier and a captured `slog` logger; plus
`server.Run` in-process and the binary built from `./cmd/api` as a child process (startup refusal,
`SIGTERM` → exit 0). The same substitutions apply.

### 7.1 Conformance: one black-box suite, two servers

`conformance/` (its own `package.json` and lockfile; TypeScript + Vitest) asserts the behavioral
contract over real HTTP, knowing nothing about either implementation:

- `globalSetup` starts one `postgres:16-alpine` container, applies `db/migrations` with dbmate (the
  same binary as `npm run db:migrate`), and prepares the target: `TARGET=node` runs
  `node node/src/http/main.ts` (requires `npm ci` in `node/`), `TARGET=go` builds `./cmd/api`.
- Each test file spawns its own server process with only `APP_ENV=test`, `PORT=0`, `FIXED_NOW`,
  `TEST_AUTH_TOKENS`, `DATABASE_URL` (and `PATH`), waits for the `server listening` log line, and
  TRUNCATEs between tests. The suite's own `pg` pool is used only for fixtures the API cannot create
  (a `completed` row) and for row-level "nothing changed" checks.
- Notifications are observed through the email stand-in's JSON log lines (contract §1.1). To assert
  that something was **not** logged, `flushLogs()` books a sentinel appointment and waits for its
  confirmation line: stdout is one ordered stream, so nothing earlier can still be in flight.
- Coverage of the contract: every endpoint (§4), every error code and its edges (§5), the validation
  order, input formats (UUID forms, the strict timestamp grammar, media types, the 1 MiB limit),
  idempotent cancel with exactly one notice, cross-tenant 404s byte-identical to an unknown id's,
  output timestamp format, 10 concurrent POSTs → one 201, 10 concurrent cancels → one notice, the
  process rules (startup refusal, fail-closed auth outside test mode, `SIGTERM`/`SIGINT` → exit 0),
  and database loss → 500 without leaks.
- Not asserted (contract §8): unknown routes, other methods, message wording, header order.

A failing conformance test is a contract violation in one implementation (fix the implementation),
or an ambiguity in the contract (fix the contract, record why).

## 8. What coverage and the race detector do NOT prove

- **Coverage** measures which lines executed, not whether anything was asserted. A test that calls
  `create()` and asserts nothing yields 100% coverage of the create path. Recorded as a diagnostic.
  It can also under-report: `src/http/main.ts` shows 0% because the E2E test runs it in a child
  process, which vitest's v8 coverage does not instrument.
- **`go test -race`** detects unsynchronized access to the *same Go memory* from goroutines in *one
  process*. Double booking is a race between *database transactions*, possibly from different
  processes on different machines. The race detector cannot see it. Only the database constraint
  and the coordinated-transaction test speak to it.

## 9. Mutation checks (manual, recorded in the TDD log)

Deliberately break the code, confirm a test fails, restore:

| Mutation | Test that must fail |
|---|---|
| Remove `tenant_id = $n` from `findById` | cross-tenant read test (integration + E2E) |
| Remove `tenant_id` from the cancel update | cross-tenant cancel test |
| Change `>` to `>=` in the future check | exact-now unit test |
| Drop the partial unique index from the migration | duplicate + concurrency tests |
| Remove `WHERE status = 'scheduled'` from the index | "cancel releases slot" test |
| Map every `23505` to `SlotUnavailable` | "only that constraint maps" test |
| Notify before `repository.create` | "no notification after failure" + ordering test |

## 10. Commands (defined at M0/M3/M6, wired into CI at M7)

```bash
# Node
npm ci
npm run test:unit          # no Docker
npm run test:integration   # requires Docker
npm run test:e2e           # requires Docker
npm run typecheck && npm run lint
npm run test:coverage      # unit project + v8 coverage of src/domain and src/application (80% thresholds)
npm run test:coverage:all  # unit + integration + e2e projects, v8 coverage of all of src/ (requires Docker)
npm start                  # the server (env: docs/behavioral-contract.md §1.1)
npm run db:migrate         # apply db/migrations with dbmate to $DATABASE_URL

# Go
go test ./...                                  # unit
go test -count=1 -tags=integration ./...       # integration + e2e (Docker), -count=1 defeats test caching
go test -race ./...
go test -race -count=1 -tags=integration ./...  # the integration suite under the race detector
go vet ./... && go vet -tags=integration ./... && golangci-lint run ./...   # .golangci.yml lints integration-tagged files too
go test -count=1 -tags=integration -coverpkg=./internal/... -coverprofile=cover.out ./... && go tool cover -func=cover.out

# Conformance (Docker; Node target needs `npm ci` in node/, Go target needs the Go toolchain)
cd conformance && npm ci
npm run conformance:node
npm run conformance:go
npm run typecheck
```

```bash
# Performance (M8; Docker + k6 + `npm ci` in node/ + Go toolchain; docs/performance.md)
perf/run.sh all all        # node|go × distinct-slots|conflict-heavy, fresh PostgreSQL 16 container per run
node perf/summarize.js     # perf/results/summary.md; exit 1 if k6 counts and database rows disagree
cd perf && npm test        # node --test of the workload and summary helpers (also a CI step)
```

```bash
# Workflow (repository root)
actionlint                 # validates .github/workflows/ci.yml (uses shellcheck for run: scripts when installed)
```

CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs the commands above in three jobs:
`node` (`npm ci`, typecheck, lint, `test:unit`, the `perf/lib` helper tests, `test:coverage`, `test:integration`, `test:e2e`,
`test:coverage:all` with an lcov artifact), `go` (`go vet` with and without the integration tag,
golangci-lint v2.15.0, unit, `-tags=integration`, `-race -tags=integration`) and `conformance`
(matrix `node`/`go`). `ubuntu-latest` runners ship with Docker, which Testcontainers uses directly.
The same commands were run from a fresh clone with empty caches at M7 ([verification](verification.md));
the first remote run is pending a push by the author.
