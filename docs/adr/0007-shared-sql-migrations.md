# ADR-0007: One set of plain-SQL migrations, shared by both implementations

- **Status:** Accepted (directory and format). Tool choice: **dbmate, accepted for Node at M3 and for Go at M6a** (both verified on macOS arm64, see below); the CI runner is still to verify at M7.
- **Date:** 2026-12-05

## Context

The spec's suggested layout has `node/migrations` and `go/migrations`. Two copies of the schema
will drift, and then the two implementations are no longer tested against the same database,
which defeats the "same behavioral contract" goal. The spec also requires that development and
integration tests run the **same** migrations (no schema built only inside test code).

## Decision

- A single root directory, `db/migrations/`, of **plain SQL** files, versioned by timestamp prefix.
- Both implementations apply that directory: in development, and programmatically in integration
  tests right after the container is ready.
- **Proposed tool: [dbmate](https://github.com/amacneil/dbmate).** It is language-agnostic, uses
  plain SQL (`-- migrate:up` / `-- migrate:down` in one file), tracks versions in a
  `schema_migrations` table, ships as an npm package (`dbmate`, v2.38.2 at the time of writing)
  and as a Go library. One tool and one tracking table for both stacks.
- Verification gate at M3 before adopting: confirm the Go library API and that the npm package runs
  on macOS arm64 and the CI runner. If either fails, fall back to the option below.

## Verification (M3, 2026-12-05)

- `npm install --save-exact -D dbmate@2.38.2` installs the `@dbmate/darwin-arm64` binary; `npx dbmate --version` → `dbmate version 2.38.2`.
- The npm package has no JS migration API. Its only export is `resolveBinary()`, so the integration helper
  (`node/tests/integration/support/postgres.ts`) runs the binary with `execFile`: `--url <container uri>?sslmode=disable
  --migrations-dir ../db/migrations --no-dump-schema migrate`. `sslmode=disable` is needed because dbmate's `pq` driver defaults to TLS.
- Integration tests prove the files apply (`schema_migrations` has one version, `pg_indexes` shows the partial index)
  and that `rollback` followed by `migrate` works.
- The fallback (tiny runners) was **not** needed. The Go side (library API or the same binary) is checked at M6.

## Verification (M6a, Go, 2026-12-05)

- Library: `github.com/amacneil/dbmate/v2` v2.38.2 (`pkg/dbmate`) with the driver package
  `github.com/amacneil/dbmate/v2/pkg/driver/postgres` imported for its side effect (it registers `postgres://`; it uses `lib/pq`,
  so the URL also needs `?sslmode=disable`).
- The integration helper (`go/internal/infrastructure/postgres/pgtest/migrate.go`) calls `dbmate.New(url)`, sets
  `MigrationsDir` to the repository's `db/migrations` (resolved from the source file, so it does not depend on the directory
  `go test` runs in), `AutoDumpSchema = false` (the Node runner's `--no-dump-schema`) and `Log = io.Discard`, then `Migrate()`
  or `Rollback()`. No binary, no shelling out.
- Integration tests prove it: `schema_migrations` holds `20261205200623`, `pg_indexes` shows the partial unique index, and
  `Rollback()` then `Migrate()` works on a dedicated container.
- Same files, same tool, same tracking table for both stacks. The fallback (tiny runners) was **not** needed.

## Use in the conformance suite (M6b, 2026-12-05)

- `conformance/` has its own `dbmate@2.38.2` dev dependency and runs the binary exactly like `npm run db:migrate`
  (`--migrations-dir ../db/migrations --no-dump-schema migrate`, `?sslmode=disable`) against its container before starting
  either server. Neither server migrates on startup, so both are tested against the schema an operator would create.

## Alternatives considered

| Option | Verdict |
|---|---|
| `node-pg-migrate` + `golang-migrate` | Two tools, two formats, two tracking tables: the drift problem moves from files to tooling. |
| A tiny hand-written runner in each language (~40 lines: sort `*.sql`, run each in a transaction, record version) | Fully explainable and zero dependencies. **Fallback** if dbmate fails verification. Cost: hand-rolled code that has to handle partial failures correctly. |
| ORM-generated schema (Prisma, GORM AutoMigrate) | Hides the partial unique index and the `CHECK` constraint, which are the point of the project. |
| `CREATE TABLE` inside test setup | Explicitly forbidden by the spec; dev and test schemas would diverge. |

## Consequences

- The schema is reviewed as SQL, exactly as PostgreSQL will execute it.
- Down migrations exist for local iteration; production rollback strategy is out of scope.

## Interview answer (30 s)

"Both implementations run against the same database schema, so there is one migrations directory
of plain SQL, applied by the same tool in development and in integration tests. Two copies would
drift, and then 'same behavior' would be tested against different databases. I kept it plain SQL
because the partial unique index and CHECK constraint are the heart of the design, and I wanted
them visible, not generated."
