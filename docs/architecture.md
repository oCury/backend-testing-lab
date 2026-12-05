# Architecture

> Style: **ports and adapters (hexagonal), kept deliberately thin.** Four layers, three ports, no
> framework in the core. The goal is not architectural purity; it is that every business rule can
> be tested in milliseconds without Docker, and every infrastructure behavior can be tested against
> the real thing.

## 1. Component view

```mermaid
flowchart TD
    A[HTTP API] --> B[AppointmentController / handlers]
    B --> C[AppointmentService]
    C --> D[AppointmentRepository port]
    C --> E[NotificationService port]
    C --> K[Clock port]
    D --> F[PostgreSQL adapter]
    D --> G[InMemory fake]
    E --> H[Logging notifier - stands in for email]
    E --> I[Recording mock]
    K --> L[System clock]
    K --> M[Fixed clock]
    F --> J[(PostgreSQL 16 / Testcontainer)]
```

## 2. Layers and the dependency rule

Dependencies point **inward only**. The domain knows nothing about the outside world.

| Layer | Contains | May import | Must not import |
|---|---|---|---|
| **Domain** | `Appointment` entity, `AppointmentStatus`, state transitions, domain errors, slot/time rules | nothing project-external | HTTP framework, DB driver, logger, env |
| **Application** | `AppointmentService` (use cases: create, get, listForDoctor, cancel), port interfaces | domain | HTTP framework, DB driver |
| **Infrastructure** | `PostgresAppointmentRepository`, migration runner, notifier adapters, system clock | application ports, domain, `pg` / `pgx` | HTTP framework |
| **HTTP** | routes/handlers, request validation, auth adapter, error → status mapping, config, composition root | application, domain, infrastructure (composition root only) | DB driver directly (ESLint `no-restricted-imports`; the pool and `reusingPoolQueries(pool)` come from `infrastructure/postgres-pool.ts`) |

**Why ports belong to the application layer:** the service *declares* what it needs
("something that can persist an appointment"), and infrastructure *provides* it. That is
dependency inversion: the high-level policy does not depend on the low-level detail; both depend on
the abstraction, and the abstraction is owned by the policy.

**Composition root:** one place (`src/http/server.ts` / `go/internal/server/server.go`, started by `cmd/api/main.go`) wires concrete adapters
into the service. Tests build their own composition with fakes. Nothing calls `new
PostgresRepository()` inside the service.

## 3. Ports (three, plus a minimal logger)

```ts
interface AppointmentRepository {
  create(appointment: Appointment): Promise<void>;                 // throws SlotUnavailableError
  findById(tenantId: TenantId, id: AppointmentId): Promise<Appointment | null>;
  listScheduledForDoctor(tenantId: TenantId, doctorId: DoctorId): Promise<Appointment[]>;
  cancelIfScheduled(tenantId: TenantId, id: AppointmentId): Promise<CancelOutcome>;
}

interface NotificationService {
  requestConfirmation(appointment: Appointment): Promise<void>;
  requestCancellationNotice(appointment: Appointment): Promise<void>; // [P] see ADR-0004
}

interface Clock { now(): Date }

// Minimal logger port: the only log call the application makes is the best-effort notification
// failure (BR9). The HTTP layer adapts it to the framework logger.
interface Logger { error(message: string, context: Readonly<Record<string, unknown>>): void }

type CancelOutcome =
  | { kind: 'cancelled'; appointment: Appointment }          // this call performed the transition
  | { kind: 'already_cancelled'; appointment: Appointment }  // idempotent repeat
  | { kind: 'not_cancellable'; appointment: Appointment }    // completed
  | { kind: 'not_found' };                                    // missing or another tenant's
```

Node implementation: [`node/src/application/ports.ts`](../node/src/application/ports.ts).

Go mirrors these with `context.Context` as the first parameter and `error` as the last return
([`go/internal/application/ports.go`](../go/internal/application/ports.go)). Go-specific choices: `FindByID` returns
`(appointment, found bool, err error)` (the comma-ok idiom, so `Appointment` stays a value type instead of a nil-able pointer);
`CancelOutcome` is a struct with a `Kind` enum whose zero value is deliberately invalid; the `Logger` port is
`ErrorContext(ctx, msg, args...)`, which `*slog.Logger` satisfies without an adapter; domain errors are sentinels for
`errors.Is` plus a typed `*InvalidStateTransitionError` for `errors.As`.

Design notes:
- **Every repository method that reads or mutates a row takes `tenantId` explicitly.** There is no
  `findById(id)` overload that could be called by mistake. Tenant scoping is part of the method
  signature, so forgetting it is a compile error, not a code-review catch.
- `cancelIfScheduled` is a **compare-and-set**, not "load, mutate, save". See
  [ADR-0004](adr/0004-idempotent-cancellation.md).
- No `IdGenerator` port: IDs are generated with `crypto.randomUUID()` / `uuid.New()`. Tests assert
  the *shape* of the ID, not its value. Add a port only if a test genuinely needs a fixed ID
  (YAGNI, as the spec requires).
- No `UnitOfWork` / transaction port: every use case is a single SQL statement. Add one when the
  transactional outbox arrives ([ADR-0005](adr/0005-best-effort-notification-after-commit.md)).

## 4. Request flows

### 4.1 Create

```mermaid
sequenceDiagram
    participant C as Client
    participant H as HTTP layer
    participant S as AppointmentService
    participant K as Clock
    participant R as Repository
    participant N as Notifier
    C->>H: POST /appointments (Bearer token, JSON)
    H->>H: resolve tenant (401) / parse + validate (400)
    H->>S: create(tenantId, doctorId, patientId, scheduledAt)
    S->>K: now()
    S->>S: Appointment.schedule(...) enforces future + slot grid
    S->>R: create(appointment)
    alt unique_active_appointment violated
        R-->>S: SlotUnavailableError
        S-->>H: error (no notification)
        H-->>C: 409 SLOT_UNAVAILABLE
    else committed
        R-->>S: ok
        S->>N: requestConfirmation(appointment)
        Note over S,N: failure is caught and logged, not rethrown
        S-->>H: appointment
        H-->>C: 201 Created
    end
```

Notice there is **no availability check** before the insert. See
[ADR-0002](adr/0002-database-constraint-as-concurrency-guard.md).

### 4.2 Cancel

```mermaid
sequenceDiagram
    participant S as AppointmentService
    participant R as Repository
    participant DB as PostgreSQL
    S->>R: cancelIfScheduled(tenantId, id)
    R->>DB: UPDATE ... SET status='cancelled' WHERE id=$1 AND tenant_id=$2 AND status='scheduled' RETURNING *
    alt 1 row updated
        R-->>S: {kind: "cancelled", appointment}
        S->>S: request cancellation notice (best-effort)
    else 0 rows
        R->>DB: SELECT ... WHERE id=$1 AND tenant_id=$2
        alt not found
            R-->>S: {kind: "not_found"}
        else status = cancelled
            R-->>S: {kind: "already_cancelled", appointment}
        else status = completed
            R-->>S: {kind: "not_cancellable", appointment}
        end
    end
```

The domain still owns the transition table (`scheduled → cancelled` allowed, `completed →
cancelled` forbidden, `cancelled → cancelled` idempotent). The repository's `WHERE status =
'scheduled'` is how that rule is applied **atomically** in storage. The domain rules are unit-tested
on the entity; the atomicity is integration-tested against PostgreSQL.

## 5. Data model

```sql
CREATE TABLE appointments (
    id           UUID PRIMARY KEY,
    tenant_id    UUID NOT NULL,
    doctor_id    UUID NOT NULL,
    patient_id   UUID NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    status       VARCHAR(20) NOT NULL
        CHECK (status IN ('scheduled', 'cancelled', 'completed'))
);

CREATE UNIQUE INDEX unique_active_appointment
    ON appointments (tenant_id, doctor_id, scheduled_at)
    WHERE status = 'scheduled';
```

| Query | Index that serves it |
|---|---|
| Get by ID (`id = $1 AND tenant_id = $2`) | Primary key on `id`; `tenant_id` is a residual filter on one row. |
| Doctor schedule (`tenant_id = $1 AND doctor_id = $2 AND status = 'scheduled' ORDER BY scheduled_at`) | The partial unique index itself: same predicate, same column order, already sorted. One index enforces the invariant **and** serves the read path. |
| Cancel (`id = $1 AND tenant_id = $2 AND status = 'scheduled'`) | Primary key. |

Notes worth knowing:
- `TIMESTAMPTZ` stores an absolute instant (internally UTC). The session time zone only affects
  rendering; the driver converts to `Date` / `time.Time`, so the API never depends on it.
- The schema stores **no personal data**, only opaque UUIDs. That is intentional for an educational
  healthcare-adjacent system.
- `status` uses `VARCHAR + CHECK` rather than a PostgreSQL `ENUM`: adding a value to a `CHECK` is a
  simple constraint swap, while altering an enum type has historically had transaction and
  ordering restrictions.

## 6. Repository layout

```text
backend-testing-lab/
  db/migrations/              # shared by both implementations (ADR-0007)
  node/
    src/{domain,application,infrastructure,http}/
                              # http/: app.ts (buildApp), appointment-routes.ts, schemas.ts, rfc3339.ts,
                              #   request-body.ts, error-mapping.ts, http-errors.ts, http-status.ts, envelope.ts,
                              #   appointment-dto.ts, auth.ts, config.ts,
                              #   server.ts (composition root), main.ts (npm start)
                              # infrastructure/: PostgreSQL repository + row mapper + pool, logging notifier,
                              #   JSON logger, clocks
    tests/{unit,integration,e2e}/
    tests/unit/{domain,application,infrastructure}/  # unit tests (no Docker)
    tests/unit/http/          # HTTP component tests: app.inject() with fakes (no Docker)
    tests/e2e/support/        # E2E server lifecycle, fetch client, child-process runner
    tests/contract/           # repository contract suite, run on the fake (unit) and PostgreSQL (integration)
    tests/support/            # test doubles: in-memory fake, fixed clock, recording notifier/logger, fixtures
    tests/integration/support/  # Testcontainers PostgreSQL 16 lifecycle + dbmate runner
    package.json  package-lock.json  tsconfig.json  vitest.config.ts  eslint.config.js  .nvmrc
  go/
    cmd/api/                  # main: signal.NotifyContext(SIGTERM, SIGINT) → server.Run (env: behavioral-contract §1.1)
    internal/domain/          # Appointment value, statuses, transitions, slot grid, errors (no project or I/O imports)
    internal/application/     # ports, AppointmentService
    internal/application/apptest/   # test doubles, fixtures, RunRepositoryContract (imported only by _test files)
    internal/infrastructure/postgres/         # pgx/v5 repository; *_integration_test.go behind //go:build integration
    internal/infrastructure/postgres/pgtest/  # (integration tag) Testcontainers PostgreSQL 16 lifecycle + dbmate Go library
    internal/httpapi/         # net/http layer: ServeMux routes, auth, body + schema validation, RFC 3339 parser,
                              #   error table, envelope, DTO, LoadConfig
    internal/server/          # composition root (Compose), process lifecycle (Run), JSON slog logger;
                              #   E2E tests behind //go:build integration
    internal/infrastructure/clock/   # System and Fixed clocks (FIXED_NOW)
    internal/infrastructure/notify/  # LoggingNotifier: the email stand-in
    go.mod  go.sum  .golangci.yml   # golangci-lint: depguard enforces the dependency rule
  conformance/                # black-box HTTP suite run against both servers (ADR-0001, M6b): own package.json,
                              #   support/ (container + dbmate, server process, fetch client), tests/; TARGET=node|go
  perf/                       # k6 (M8): distinct-slots.js, conflict-heavy.js, lib/ (pure workload + summary helpers,
                              #   node --test), run.sh (container + server + warm-up + measured run), summarize.js;
                              #   results/ is git-ignored except summary.md (docs/performance.md)
  docs/                       # spec, contract, architecture, testing strategy, ADRs, TDD log, verification
  .github/workflows/ci.yml    # GitHub Actions (M7): node, go and conformance (matrix node/go) jobs
  README.md
```

Deviation from the spec's suggested layout: migrations moved from `node/migrations` +
`go/migrations` to a single `db/migrations` (see [spec-analysis G11](spec-analysis.md)). Go's HTTP
package is named `httpapi` to avoid shadowing the standard library's `net/http` import name.

## 7. Node ↔ Go mapping

| Concern | Node.js (TypeScript) | Go |
|---|---|---|
| HTTP | Fastify (`app.inject()` for in-process tests) | `net/http`, Go 1.22+ `ServeMux` patterns (`POST /appointments/{id}/cancel`) |
| Validation | `zod` schemas at the HTTP boundary (`.strict()`) | `json.Valid` (rejects trailing data), then a `map[string]json.RawMessage` with exactly the three keys and string values + explicit checks. `DisallowUnknownFields()` alone is not enough: struct decoding matches field names case-insensitively (`DOCTOR_ID` would pass) |
| DB driver | `pg` (`Pool`) | `pgx/v5` (`pgxpool`) |
| Unique violation | `err.code === '23505' && err.constraint === 'unique_active_appointment'` | `errors.As(err, &pgErr)`, `pgErr.Code == "23505"`, `pgErr.ConstraintName` |
| Domain errors | classes extending `Error`, checked with `instanceof` | sentinel/typed errors, checked with `errors.Is` / `errors.As` |
| Cancellation, deadlines | `AbortSignal` (rarely needed here) | `context.Context` on every port method |
| Unit tests | Vitest | `testing`, table-driven |
| Integration | `@testcontainers/postgresql` | `testcontainers-go/modules/postgres`, build tag `integration` |
| HTTP tests | `app.inject()` + real server on port 0 for E2E | `httptest.NewRecorder` / `httptest.NewServer` |
| Timestamp output | `date.toISOString()` (always ms) | `t.UTC().Format("2006-01-02T15:04:05.000Z07:00")` (Go's `time.RFC3339` would drop the ms) |
