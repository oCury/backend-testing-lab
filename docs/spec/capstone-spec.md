# Capstone Project — Multi-Tenant Appointment Scheduling System

**Language:** Technical English  
**Level:** Intermediate to advanced  
**Purpose:** Backend engineering, TDD, real infrastructure testing, concurrency and portfolio development.

## 1. Instructions for Claude

Act as a senior backend engineer and technical mentor. Use this document as the project's requirements and acceptance criteria. Work incrementally, explaining architectural decisions in technical English.

- Inspect the existing repository before making changes. Preserve unrelated work.
- Implement the Node.js version first, then reproduce the same behavior in Go. If the repository already uses one of these stacks, start there.
- Follow strict Red, Green, Refactor cycles: write one behavioral test, run it, observe the expected failure, implement the minimum behavior, rerun the tests, and refactor.
- Do not generate the complete application before writing tests.
- Show commands, actual test results and relevant failures at each milestone. Never claim tests passed if they were not executed.
- Keep domain logic decoupled from infrastructure; avoid speculative abstractions.
- Stop at each milestone for a short explanation and review before progressing unless asked to continue automatically.
- Use synthetic data only. This is an educational backend, not a production healthcare system.

## 2. Objective and scope

Build an appointment scheduling API for multiple healthcare organizations (tenants). Each tenant has its own doctors, patients and appointments. Users must never access another tenant's appointments. Prevent duplicate active bookings even under concurrent requests.

For the initial version, assume predefined, non-overlapping time slots, UTC timestamps and a single appointment per doctor and slot within a tenant. Variable-length appointment overlap detection, authentication providers, actual email delivery, billing, UI and production deployment are outside the initial scope.

## 3. Technology stack

| Component | Node.js | Go |
|---|---|---|
| Language | TypeScript | Go |
| HTTP | Express or Fastify | net/http |
| Database | PostgreSQL 16 | PostgreSQL 16 |
| Driver | pg | pgx/v5 |
| Unit tests | Vitest | testing |
| Integration | @testcontainers/postgresql | testcontainers-go/modules/postgres |
| HTTP tests | Supertest or framework injection | httptest |
| CI | GitHub Actions | GitHub Actions |

Use compatible dependency versions, commit lockfiles, and document prerequisites. Docker must be available for integration tests. Do not silently substitute an in-memory database when Docker is unavailable.

## 4. Architecture

```mermaid
flowchart TD
    A[HTTP API] --> B[AppointmentController]
    B --> C[AppointmentService]
    C --> D[AppointmentRepository interface]
    C --> E[NotificationService interface]
    C --> K[Clock interface]
    D --> F[PostgreSQL Repository]
    D --> G[InMemory Fake]
    E --> H[Email Gateway]
    E --> I[Notification Mock]
    F --> J[PostgreSQL Testcontainer]
```

### Responsibilities

- **Domain:** Appointment entity, status transitions, validation and domain errors.
- **Application:** Create, cancel and retrieve appointments; coordinate dependencies.
- **Ports:** Repository, notification service and clock interfaces.
- **Infrastructure:** PostgreSQL implementation, migrations, notification adapter.
- **HTTP:** Parse and validate input, obtain trusted tenant context, map domain errors to HTTP responses.

Inject dependencies instead of creating them inside the service. The domain must not import HTTP frameworks or database drivers.

### Suggested repository structure

```text
backend-testing-lab/
  node/
    src/
      domain/
      application/
      infrastructure/
      http/
    tests/
      unit/
      integration/
      e2e/
    migrations/
    package.json
  go/
    cmd/api/
    internal/
      domain/
      application/
      infrastructure/
      http/
    migrations/
    go.mod
  docs/
    architecture.md
    testing-strategy.md
    tdd-log.md
  .github/workflows/
  README.md
```

Adapt to the existing repository rather than introducing duplicate structures.

## 5. Database model

Use migrations, not schema creation embedded exclusively in test code. The same migrations must run in development and integration tests.

```sql
CREATE TABLE appointments (
    id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL,
    doctor_id UUID NOT NULL,
    patient_id UUID NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) NOT NULL
        CHECK (status IN ('scheduled', 'cancelled', 'completed'))
);

CREATE UNIQUE INDEX unique_active_appointment
ON appointments (tenant_id, doctor_id, scheduled_at)
WHERE status = 'scheduled';
```

This is the minimum educational schema. If doctors and patients are modeled as persistent entities, enforce tenant-consistent references using composite foreign keys, and test them. In the minimal implementation their IDs are supplied by synthetic fixtures; do not claim membership validation is implemented unless it actually is.

The partial unique index releases cancelled slots and prevents simultaneous active bookings. It does not prevent overlap between arbitrary time ranges. Every repository lookup, update and cancellation must be scoped by tenant ID. The unique index alone does not enforce tenant isolation.

## 6. Functional requirements

| ID | Requirement | Primary testing boundary |
|---|---|---|
| FR01 | Create a valid appointment | Unit + integration |
| FR02 | Reject appointments in the past or at the current instant | Unit |
| FR03 | Reject duplicate active slots in the same tenant | Integration |
| FR04 | Cancel a scheduled appointment and release its slot | Unit + integration |
| FR05 | Request confirmation only after successful persistence | Unit with mock |
| FR06 | Isolate all tenant reads and writes | Integration + E2E |
| FR07 | Retrieve a doctor's schedule in chronological order | Integration |
| FR08 | Prevent concurrent duplicate bookings | Integration |
| FR09 | Validate complete HTTP workflows | E2E |
| FR10 | Evaluate scheduling API under load | Performance |

### Business rules

1. A new appointment begins in the scheduled state.
2. Its timestamp must be strictly later than the injected clock's current time.
3. A doctor cannot have two scheduled appointments at the same timestamp within the same tenant.
4. Identical doctor IDs and timestamps may coexist across different tenants.
5. Only scheduled appointments may be cancelled. Define repeated cancellation as idempotent success, without additional notifications. Completed appointments cannot be cancelled.
6. A cancelled slot may be booked again with a new appointment ID.
7. A tenant attempting to retrieve or cancel another tenant's appointment receives the same not-found response as for a nonexistent appointment.
8. A failed booking must not trigger a confirmation request.
9. A notification failure after persistence must not falsely report that the appointment was never created. Document the MVP's best-effort notification behavior; reliable delivery via a transactional outbox is an optional extension.

## 7. HTTP contract

For the educational API, inject tenant identity through a trusted test authentication adapter. Do not treat an arbitrary client-supplied tenant header as secure production authentication. In a deployed system derive tenant context from verified identity and authorization.

| Method | Path | Success |
|---|---|---|
| POST | /appointments | 201 Created |
| GET | /appointments/:id | 200 OK |
| GET | /doctors/:id/appointments | 200 OK |
| POST | /appointments/:id/cancel | 200 OK |

Example create request:

```json
{
  "doctor_id": "11111111-1111-4111-8111-111111111111",
  "patient_id": "22222222-2222-4222-8222-222222222222",
  "scheduled_at": "2030-01-15T14:00:00Z"
}
```

Use a frozen clock before the example timestamp in deterministic tests.

Error contract: 400 for malformed input or invalid timestamp; 404 for missing or inaccessible appointment; 409 for a slot conflict or invalid state transition; 500 for unexpected infrastructure failures. Return stable machine-readable error codes, avoiding raw SQL errors and sensitive data.

## 8. Testing strategy

### 8.1 Unit tests

Use fake repositories, stub responses, notification mocks and a fixed clock. Test business behavior instead of private implementation details.

- [ ] Create a valid future appointment.
- [ ] Reject past timestamps and the exact current time.
- [ ] Accept the first valid future time at the supported precision.
- [ ] Create appointments with scheduled status.
- [ ] Reject invalid state transitions.
- [ ] Cancel scheduled appointments and handle repeated cancellation.
- [ ] Verify notification requested once after successful persistence.
- [ ] Verify notification not requested after repository failure.
- [ ] Simulate a notification failure and verify the documented outcome.

### 8.2 Integration tests with real PostgreSQL

- [ ] Start a temporary PostgreSQL container using Testcontainers.
- [ ] Wait for service readiness, obtain the dynamic connection URI and apply real migrations.
- [ ] Create and retrieve persisted appointments.
- [ ] Verify unknown IDs return not-found.
- [ ] Verify duplicate active slots produce the expected unique violation (SQLSTATE 23505).
- [ ] Map only the relevant booking constraint violation to a slot conflict.
- [ ] Verify the same slot is allowed for different tenants and different doctors.
- [ ] Verify cross-tenant reads, lists and cancellation attempts cannot leak or modify data.
- [ ] Verify cancelled appointments release their slot.
- [ ] Verify chronological ordering and tenant filtering.
- [ ] Verify database rollback where applicable.
- [ ] Verify concurrent duplicate requests leave exactly one active appointment.
- [ ] Close pools before terminating containers, including failure paths.

Use independent fixtures, truncate tables between serial tests or isolate schemas/databases for parallel tests. Avoid hardcoded host ports and fixed startup sleeps. Use fresh cleanup contexts in Go. Integration tests must not touch production databases.

### 8.3 End-to-end tests

Start the application with its real repository and temporary PostgreSQL database; replace actual email delivery with a controlled test adapter.

- [ ] Create, retrieve, list and cancel through HTTP.
- [ ] Verify HTTP error statuses and response codes.
- [ ] Verify cross-tenant isolation at the public API boundary.
- [ ] Verify concurrent booking requests return one success and one conflict.
- [ ] Verify malformed and missing fields are rejected.

Document which dependencies remain substituted and therefore what the E2E boundary covers.

## 9. Concurrency challenge

Two requests can both observe an available slot before inserting. A check-then-insert sequence alone is insufficient; PostgreSQL's unique index must enforce the invariant.

```mermaid
sequenceDiagram
    participant A as Request A
    participant DB as PostgreSQL
    participant B as Request B
    A->>DB: Check availability
    B->>DB: Check availability
    DB-->>A: Available
    DB-->>B: Available
    A->>DB: Insert and commit
    B->>DB: Insert same slot
    DB-->>A: Success
    DB-->>B: Unique violation
```

Either request may win.

### Node.js example (adapt to your repository)

```typescript
it('prevents concurrent duplicate bookings', async () => {
  const results = await Promise.allSettled([
    repository.create(appointmentA),
    repository.create(appointmentB)
  ]);

  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);

  // Additionally assert the specific conflict error and exactly one
  // active persisted appointment for this tenant, doctor and slot.
});
```

### Go example (adapt to your repository)

```go
results := make(chan error, 2)
start := make(chan struct{})

go func() {
    <-start
    results <- repository.Create(ctx, appointmentA)
}()

go func() {
    <-start
    results <- repository.Create(ctx, appointmentB)
}()

close(start)

var successes, failures int
for i := 0; i < 2; i++ {
    if err := <-results; err == nil {
        successes++
    } else {
        failures++
        // Assert the expected conflict error.
    }
}

if successes != 1 || failures != 1 {
    t.Fatalf("expected one success and one failure, got %d and %d",
        successes, failures)
}
```

The Go example assumes Create returns only an error. Use distinct appointment IDs, the same tenant, doctor and slot, and separate connections. These examples launch concurrent operations but do not by themselves establish overlapping database transactions. For a rigorous test, coordinate two transactions with synchronization barriers, hold the first insert uncommitted while the second attempts the same slot, then commit and assert the second fails. Use bounded timeouts and verify the final persisted state.

## 10. Implementation milestones

| Milestone | Deliverable | Verification gate |
|---|---|---|
| M0 | Repository scaffold and dependency setup | Test runner works |
| M1 | Domain and clock | Red/Green/Refactor evidence for each rule |
| M2 | Application service and test doubles | Unit suite passes |
| M3 | Migrations and repository | Real PostgreSQL integration suite passes |
| M4 | Tenant isolation and concurrency | Negative and concurrent cases pass |
| M5 | HTTP API | E2E workflows pass |
| M6 | Go implementation | Equivalent behavior and integration tests |
| M7 | CI and documentation | Reproducible clean-checkout execution |
| M8 | Performance exercise | Measured latency, throughput and error rate |

### TDD log template

For each behavior, record:

- Requirement ID and expected behavior.
- RED: exact test command and observed failure reason.
- GREEN: minimum implementation and test result.
- REFACTOR: change made and test result (or explain why no refactor is needed).
- Trade-offs or open questions.

Do not write fabricated logs.

## 11. Commands and CI

Suggested scripts for Node.js:

```bash
npm ci
npm run test:unit
npm run test:integration
npm run test:e2e
```

Go:

```bash
go test ./...
go test -count=1 -tags=integration ./...
go test -race ./...
```

Define the corresponding scripts and build tags in the implementation. CI must run unit tests, integration tests with Docker, HTTP tests, linting and type/build checks. Record coverage as a diagnostic, not a substitute for meaningful assertions. Optionally perform manual mutation testing by removing tenant filtering or changing the time comparison; restore the implementation after verifying tests catch the defect.

Performance exercise: use a synthetic workload with distinct slots to measure successful booking throughput and a separate conflict-heavy workload. Report p50/p95/p99 latency, request rate, expected conflicts and unexpected errors. Document the hardware, test configuration and observed bottlenecks; do not invent targets or results.

## 12. Definition of done

- [ ] All FR01–FR10 requirements evaluated, with any explicitly deferred item documented.
- [ ] Unit tests use meaningful behavioral assertions and appropriate doubles.
- [ ] Real PostgreSQL integration tests run successfully.
- [ ] Migrations, constraints, tenant isolation and concurrency are verified.
- [ ] HTTP tests validate critical workflows and failure cases.
- [ ] Node.js and Go implementations follow the same behavioral contract.
- [ ] CI is configured and actual verification results are recorded.
- [ ] README contains setup instructions, architecture diagram and example requests.
- [ ] Testing strategy and technical trade-offs are documented in English.
- [ ] No credentials or real patient data are committed.

## 13. Interview preparation

Be prepared to explain:
- Why use a fake for unit testing and a real PostgreSQL container for integration testing?
- Why is a database constraint necessary even after an availability check?
- How are test data and tenant boundaries isolated?
- What happens when confirmation fails after the database commits?
- Why do coverage and the Go race detector not prove database consistency?
- How would the architecture evolve to support variable-duration appointments and reliable notifications?

## 14. First prompt to Claude

Read this file as the project specification. Inspect the repository and start milestone M0, then proceed to M1 using strict TDD. Do not implement all milestones in one step. Show the actual Red, Green and Refactor evidence for the first business rule, explain the design in technical English, and pause for my review. Keep the code simple and avoid introducing infrastructure until the domain behavior is tested.

## References

- https://vitest.dev/guide/
- https://node.testcontainers.org/modules/postgresql/
- https://golang.testcontainers.org/modules/postgres/
- https://pkg.go.dev/testing
- https://www.postgresql.org/docs/
