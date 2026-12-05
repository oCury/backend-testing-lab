# Roadmap and Milestone Gates

Each milestone ends with a **pause for review** (spec §1) unless explicitly told to continue. A
milestone is done only when its gate was **executed** and the output recorded, not when the code
"looks done".

| Milestone | Deliverable | Gate (must be run, output recorded) | Status |
|---|---|---|---|
| M0 | Node scaffold: `package.json` + lockfile, TypeScript strict, Vitest projects (unit/integration/e2e), ESLint, `.nvmrc` | `npm run test:unit` executes (a trivial test passes); `npm run typecheck` passes | Done (2026-12-05) |
| M1 | Domain + clock: `Appointment`, status transitions, future rule, slot grid, domain errors | RED/GREEN/REFACTOR entries in `tdd-log.md` for **each** rule | Done (2026-12-05) |
| M2 | `AppointmentService`, ports, in-memory fake, recording notifier, fixed clock | Unit suite green; notification ordering and failure tests present | Done (2026-12-05) |
| M3 | `db/migrations`, PostgreSQL adapter, Testcontainers setup, repository contract suite | Integration suite green against real PostgreSQL 16; contract suite green on fake **and** PostgreSQL | Done (2026-12-05) |
| M4 | Tenant isolation + concurrency | Cross-tenant negative tests; naive + barrier-coordinated concurrency tests; mutation checks recorded | Done (2026-12-05, Node) |
| M5 | Fastify HTTP API, test auth adapter, error mapping, E2E | HTTP component + E2E suites green; E2E boundary documented | Done (2026-12-05, Node) |
| M6 | Go implementation + `conformance/` suite | Go unit + integration (`-tags=integration`) + `-race` green; conformance suite green against **both** servers | Done (2026-12-05): **M6a** Go domain, application, contract suite, PostgreSQL adapter, isolation, concurrency; **M6b** Go HTTP server (`cmd/api`, `internal/httpapi`, `internal/server`), Go E2E, `conformance/` (107 tests green on Node and on Go) |
| M7 | GitHub Actions CI + README completion | `actionlint` passes; every CI command green in a fresh `git clone` with empty caches (commands + counts recorded in [verification.md](verification.md)); link to the first green remote run recorded once the author pushes | Done locally (2026-12-05): `.github/workflows/ci.yml` (jobs `node`, `go`, `conformance` matrix node/go), `actionlint` 1.7.12 exit 0. Clean clone of `450f79b` with empty npm/Go caches, all 21 steps exit 0: Node 171 unit + 36 integration + 26 E2E (233, coverage of `src/` 90.73% statements), Go `golangci-lint` `0 issues.`, 303 tests + subtests pass with `-tags=integration`, `-race` clean, conformance 107/107 on Node and 107/107 on Go. dbmate verified on linux-x64. **Remote GitHub Actions run: pending a push by the author** (agents may not push), so no link yet |
| M8 | k6 performance exercise, both servers | Report with hardware, config, p50/p95/p99, RPS, expected vs unexpected errors, bottlenecks | Done (2026-12-05): `perf/` (k6 `distinct-slots` + `conflict-heavy`, `run.sh`, `summarize.js`, unit-tested helpers); 4 measured runs (32 VUs, 10 s warm-up + 30 s) on fresh PostgreSQL 16 containers, **0 unexpected errors**, k6 counts cross-checked against the database; report in [performance.md](performance.md). The first run found a Node defect (pg-pool discarded a connection on every expected 409 → port exhaustion → 500), fixed test-first |
| Review fixes | Fix the external review's HIGH finding, close the listed contract gaps with tests | Every CRITICAL/HIGH fixed test-first; full gate of every stack re-run | Done (2026-12-05): Node cancel now ignores a body of any size (was `400` over 1 MiB); new contract rules: DATABASE_URL must be parseable (port 1–65535, one libpq `sslmode`), refused at start-up on both servers (Go no longer reports it on stdout), and timestamp rule 5 (UTC year 0000–9999). New tests: in-flight request finished on SIGTERM/SIGINT (conformance), v4 ids (conformance), Bearer case (Node unit + E2E), Go barrier persisted state. Gate: Node 199 unit + 38 integration + 28 E2E (265, `src/` statements 91.66%), Go `0 issues.`, 308 tests + subtests with `-tags=integration`, `-race` clean, statements 93.1%; conformance 116/116 on Node and on Go. Small perf artifacts now committed. Remote CI run: still pending a push |

## Prerequisites per milestone

| Needed from | Requirement | State on 2026-12-05 |
|---|---|---|
| M0 | Node.js (LTS line) + npm | v26.13.0 / 11.20.0: OK |
| M3 | Docker daemon | OrbStack running (verified at M3: Testcontainers started `postgres:16-alpine` on random ports) |
| M6 | Go ≥ 1.22 (routing patterns) | Go 1.27.4 (Homebrew), `go.mod` says `go 1.27`; golangci-lint 2.15.0 (Homebrew) |
| M7 | actionlint (validate the workflow) | 1.7.12 (Homebrew), with shellcheck 0.12.0 |
| M8 | k6 | v2.4.0 (Homebrew), used by `perf/run.sh` |

## Decisions D1–D3 (recommendations adopted as defaults on 2026-12-05 for the autonomous build; the author may revert)

| ID | Question | Recommendation | Affects |
|---|---|---|---|
| D1 | Enforce a slot grid? | Yes, 15 minutes, reject misaligned ([ADR-0008](adr/0008-timestamp-and-slot-contract.md)) | M1 tests for BR2 |
| D2 | Does the first cancellation request a notice? | Yes, exactly one, best-effort ([ADR-0004](adr/0004-idempotent-cancellation.md)) | M2 notifier port |
| D3 | Migration tool | dbmate, verified at M3 for Node on macOS arm64 (npm `dbmate@2.38.2`), at M6a for Go (library `github.com/amacneil/dbmate/v2` v2.38.2: migrate + rollback) at M6b in `conformance/` (npm binary) and at M7 on linux-x64 (amd64 container: `npm ci` picks `@dbmate/linux-x64`, migrate/rollback/migrate; [verification §3](verification.md)); a real CI run is pending a push; fallback: tiny runners ([ADR-0007](adr/0007-shared-sql-migrations.md)) | M3 |
