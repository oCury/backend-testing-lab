# ADR-0006: Fakes for unit tests, real PostgreSQL (Testcontainers) for integration

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The system's most important behaviors (uniqueness under concurrency, partial-index semantics,
SQLSTATE codes, `TIMESTAMPTZ` round-trips, lock waits) are properties of PostgreSQL. Business rules
(future timestamps, transitions, notification ordering) are properties of our code.

## Decision

- **Unit tests** use an in-memory fake repository, a recording notifier, and a fixed clock. No
  Docker, millisecond feedback, used for TDD inner loops.
- **Integration and E2E tests** use a disposable `postgres:16` container via Testcontainers, the real
  driver, and the real migrations.
- **No silent fallback.** If Docker is unavailable, integration tests fail with a clear message.
  They never switch to an in-memory database or SQLite.
- A shared **repository contract suite** runs against both the fake and PostgreSQL, so the fake
  cannot drift ([testing-strategy.md §4](../testing-strategy.md)).

## Alternatives considered

| Option | Verdict |
|---|---|
| Mock the DB driver (`pg.query` returns canned rows) | Tests the mock, not the SQL. A typo in a column name passes. |
| SQLite / in-memory SQL as a stand-in | Different dialect, no partial-index-with-`TIMESTAMPTZ` semantics, different locking. Passing tests would prove nothing about production. |
| `pg-mem` | Emulates PostgreSQL partially; concurrency and lock behavior are exactly where emulators diverge. |
| A shared, long-lived test database | Order-dependent tests, leftover data, risk of pointing at a real database. |
| Real PostgreSQL for unit tests too | Slow inner loop; business rules don't need it. |

## Consequences

- Docker is a hard prerequisite for `test:integration` / `test:e2e` and for CI (GitHub-hosted
  Ubuntu runners include it).
- Container startup costs seconds, so one container per test file, truncation between tests.
- Dynamic ports guarantee tests never touch a developer's PostgreSQL on 5432.

## Interview answer (30 s)

"I use fakes where the behavior is mine and real PostgreSQL where the behavior is the database's.
Business rules run in milliseconds against an in-memory fake. Uniqueness, the partial index,
SQLSTATE 23505 and lock waits only exist in PostgreSQL, so those tests run against a throwaway
Testcontainers instance with the real migrations. And to stop the fake from lying, the same
repository contract tests run against both."
