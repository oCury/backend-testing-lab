# Glossary

| Term | Meaning in this project |
|---|---|
| **Tenant** | A healthcare organization. Owns its doctors, patients and appointments. Data must never cross tenants. |
| **Multi-tenancy (shared schema)** | All tenants in the same tables, separated by a `tenant_id` column. Cheapest model; isolation depends on every query filtering correctly. |
| **Slot** | A (doctor, `scheduled_at`) pair; proposed to sit on a fixed 15-minute grid (ADR-0008). At most one active appointment per slot per tenant. |
| **Active appointment** | `status = 'scheduled'`. Only active rows participate in the uniqueness rule. |
| **Partial unique index** | A unique index with a `WHERE` clause; uniqueness is enforced only among rows matching the predicate. Here: lets cancelled rows keep the same (tenant, doctor, time). |
| **SQLSTATE 23505** | PostgreSQL `unique_violation`. Mapped to `SLOT_UNAVAILABLE` only for constraint `unique_active_appointment`. |
| **SQLSTATE 23P01** | `exclusion_violation`. Would replace 23505 if slots become variable-length ranges with an `EXCLUDE` constraint. |
| **SQLSTATE 40001** | `serialization_failure` under `SERIALIZABLE`; requires retrying the transaction. |
| **TOCTOU** | Time-of-check to time-of-use: the state checked can change before it is used. The check-then-insert race. |
| **Compare-and-set (CAS)** | Update only if the current value is the expected one (`WHERE status = 'scheduled'`); the row count says whether you won. |
| **Idempotent** | Repeating the operation has the same effect as doing it once. Repeated cancel → same result, no extra notification. |
| **READ COMMITTED** | PostgreSQL's default isolation level; each statement sees data committed before it began. |
| **Port** | An interface the application layer declares and depends on (repository, notifier, clock). |
| **Adapter** | A concrete implementation of a port (PostgreSQL repository, logging notifier, system clock). |
| **Composition root** | The single place where concrete adapters are wired into the service. |
| **Fake / stub / mock / spy** | Working substitute / canned answers / records interactions for assertions / real object that also records. See [testing-strategy.md §2](testing-strategy.md). |
| **Repository contract test** | One test suite run against both the fake and the real repository, so the fake cannot drift. |
| **Testcontainers** | Library that starts disposable Docker containers from test code, with readiness waits and dynamic ports. |
| **Conformance suite** | Black-box HTTP tests written once and run against both the Node and Go servers. |
| **Transactional outbox** | Write the business row and an outgoing message in one DB transaction; a separate relay delivers messages. Gives at-least-once delivery. |
| **At-most-once / at-least-once** | Delivery guarantees: may be lost but never duplicated / never lost but may be duplicated. |
| **Row-Level Security (RLS)** | PostgreSQL policies that filter rows per session setting; DB-enforced tenant isolation. |
| **Mutation testing** | Deliberately introducing a bug to verify that a test fails. Measures test strength, unlike coverage. |
| **Race detector (`-race`)** | Go tool that detects concurrent unsynchronized memory access within one process. Blind to DB-level races. |
| **p50 / p95 / p99** | Latency percentiles: the value below which 50/95/99% of requests completed. |
