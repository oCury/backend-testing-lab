# backend-testing-lab

A multi-tenant appointment scheduling API, built **twice**: first in Node.js (TypeScript), then in
Go, against one written behavioral contract. Healthcare organizations (tenants) share one
deployment; each sees only its own appointments; a doctor can never be double-booked, even under
concurrent requests.

The domain is intentionally small. The project is about **correctness you can prove**:

- **Tenant isolation**: enforced in every query, proven by cross-tenant negative tests and
  mutation checks.
- **Concurrency safety**: a PostgreSQL partial unique index, proven by a test that forces two
  transactions to overlap.
- **Honest side effects**: notify only after commit; a failed notification never un-creates an
  appointment.
- **One contract, two languages**: a shared black-box conformance suite runs against both servers.

> Educational project with synthetic data only. Not a production healthcare system.

## Status

| Milestone | State |
|---|---|
| M0–M2 | Done: Node scaffold, domain, application service, test doubles, repository contract suite (fake). |
| M3 | Done: shared `db/migrations` (dbmate), PostgreSQL adapter, Testcontainers PostgreSQL 16, contract suite on PostgreSQL. |
| M4 | Done (Node): cross-tenant negative tests, naive + barrier-coordinated concurrency tests, 8 mutation checks recorded. |
| M5 | Done (Node): Fastify 5 HTTP API, zod validation, test-token auth, error catalogue, HTTP component tests (`app.inject()`), E2E against PostgreSQL 16 (real listener, real migrations, real entry-point process). |
| M6a | Done (Go): domain, application service, test doubles, repository contract suite on the fake and on PostgreSQL 16 (pgx/v5), shared migrations via dbmate's Go library, tenant isolation, naive + barrier-coordinated concurrency, 13 Go mutation checks, golangci-lint. |
| M6b | Done (Go + both): `net/http` server (`cmd/api`, `internal/httpapi`, `internal/server`) with the same configuration as Node, HTTP component tests (`httptest.NewRecorder`), E2E against PostgreSQL 16 (in-process and the built binary), and the shared black-box `conformance/` suite: 107 tests green against **both** servers. |
| M7 | Done locally: GitHub Actions workflow ([`.github/workflows/ci.yml`](.github/workflows/ci.yml), validated with actionlint) and every suite run green from a fresh `git clone` with empty npm and Go caches ([verification](docs/verification.md)). **A remote GitHub Actions run is pending**: the author has to push the repository (agents may not `git push`). |
| M8 | Done: k6 workloads (distinct slots, conflict-heavy) against both servers, 0 unexpected errors; hardware, config, p50/p95/p99, RPS and bottlenecks in [performance](docs/performance.md). It found and fixed a Node pool defect (a connection discarded on every 409). |
| Review fixes | Done: an external review found a Node/Go divergence (Node rejected a cancel body over 1 MiB), fixed test-first; contract gaps closed with tests (graceful shutdown finishes an in-flight request, unparseable `DATABASE_URL` refused at start-up, UTC year bound on timestamps, v4 ids, Bearer case). Conformance now has **116** tests, green against both servers ([TDD log](docs/tdd-log.md#review-fixes-2026-12-05-after-m8)). |

## Architecture at a glance

```mermaid
flowchart LR
    client([HTTP client]) -- "Bearer test token" --> http
    subgraph server ["Node (Fastify) or Go (net/http): same contract"]
        http["HTTP layer<br/>auth → JSON → schema<br/>error table + envelope"] --> svc["AppointmentService<br/>(application)"]
        svc --> dom["Appointment<br/>(domain: future rule,<br/>15-min grid, cancel table)"]
        svc --> repo["AppointmentRepository port"]
        svc --> notif["NotificationService port"]
        svc --> clock["Clock port"]
    end
    repo --> pg[("PostgreSQL 16<br/>partial unique index<br/>unique_active_appointment")]
    notif --> log["Logging notifier<br/>(email stand-in: JSON log line)"]
    mig["db/migrations<br/>(dbmate, shared)"] -.-> pg
```

The domain imports nothing from HTTP or the database (enforced by ESLint `no-restricted-imports`
and golangci-lint `depguard`). Every query carries the tenant id; the partial unique index, not
application code, prevents double-booking. Details: [architecture](docs/architecture.md).

## Documentation (reading order)

1. [Specification](docs/spec/capstone-spec.md): the original requirements (verbatim).
2. [Specification analysis](docs/spec-analysis.md): the four hard problems, 17 gaps and how each is resolved.
3. [Behavioral contract](docs/behavioral-contract.md): what both implementations must do, exactly.
4. [Architecture](docs/architecture.md): layers, ports, request flows, data model, Node ↔ Go mapping.
5. [Testing strategy](docs/testing-strategy.md): levels, test doubles, concurrency proofs, what coverage does not prove.
6. [Architecture Decision Records](docs/adr/README.md): ten decisions, each with alternatives and a 30-second interview answer.
7. [Interview guide](docs/interview-guide.md): the spec's questions plus the follow-ups interviewers ask.
8. [Glossary](docs/glossary.md) · [Roadmap](docs/roadmap.md) · [TDD log](docs/tdd-log.md) · [Verification (clean clone)](docs/verification.md) · [Performance (k6)](docs/performance.md)

## Stack

| | Node.js | Go |
|---|---|---|
| HTTP | Fastify 5, zod 4 | `net/http` (Go 1.22+ patterns) |
| DB | PostgreSQL 16, `pg` | PostgreSQL 16, `pgx/v5` |
| Tests | Vitest, `@testcontainers/postgresql` | `testing`, `testcontainers-go` |
| Migrations | shared `db/migrations` (plain SQL) | same files |
| CI | GitHub Actions | GitHub Actions |

## Prerequisites

- Node.js 26 (LTS) and npm (`node/.nvmrc`; tested with v26.13.0 / npm 11.20.0)
- Docker (required for integration, E2E and conformance tests; there is **no** in-memory fallback).
  Testcontainers starts `postgres:16-alpine` on a random port; nothing ever connects to a local PostgreSQL on 5432.
- Go 1.27 (`go/go.mod`; built and tested with 1.27.4) and, for linting, golangci-lint 2.x (`brew install golangci-lint`; CI pins v2.15.0)
- Optional: [actionlint](https://github.com/rhysd/actionlint) to validate the workflow (`brew install actionlint`)
- Optional: [k6](https://k6.io) for the performance exercise (`brew install k6`; run with v2.4.0)

## Setup (Node.js)

```bash
cd node
nvm use              # .nvmrc = 26
npm ci
npm run test:unit    # domain + application + contract suite on the in-memory fake; no Docker
npm run test:coverage
npm run typecheck
npm run lint

# Docker required (Testcontainers starts postgres:16-alpine on a random port; never touches a local 5432)
npm run test:integration   # applies db/migrations with dbmate, then runs the PostgreSQL adapter + contract suite
npm run test:e2e           # real server on an ephemeral port + real PostgreSQL + real migrations
npm run test:coverage:all  # unit + integration + e2e, v8 coverage of all of src/
```

Migrations live in `db/migrations` (plain SQL, shared by both implementations) and are applied with
[dbmate](https://github.com/amacneil/dbmate), installed as an npm dev dependency. The server does
**not** migrate on startup; run the migrations as a separate step:

```bash
DATABASE_URL="postgres://user:pass@localhost:5432/appointments?sslmode=disable" npm run db:migrate
```

## Setup (Go)

```bash
cd go
go mod download
go vet ./...
go test ./...                                   # domain + application + contract suite on the in-memory fake; no Docker
go test -race ./...
golangci-lint run ./...                         # also lints the integration-tagged files (go/.golangci.yml)

# Docker required (testcontainers-go starts postgres:16-alpine on a random port; never touches a local 5432)
go test -count=1 -tags=integration ./...        # applies db/migrations with dbmate's Go library, then the PostgreSQL suites
go test -race -count=1 -tags=integration ./...
go test -count=1 -tags=integration -coverpkg=./internal/... -coverprofile=cover.out ./... && go tool cover -func=cover.out
```

`-tags=integration` also runs the Go E2E suite (`internal/server`): the composed server behind
`httptest.NewServer`, and the binary built from `./cmd/api` as a child process.

## Conformance (both servers, one contract)

`conformance/` is a black-box suite (TypeScript + Vitest, its own lockfile) that starts a PostgreSQL 16
container, applies `db/migrations` with dbmate, starts the chosen server **process** in test mode and
asserts [the behavioral contract](docs/behavioral-contract.md) over real HTTP
([testing-strategy §7.1](docs/testing-strategy.md)). Docker required.

```bash
(cd node && npm ci)          # the Node target runs node/src/http/main.ts
cd conformance
npm ci
npm run conformance:node     # TARGET=node
npm run conformance:go       # TARGET=go: builds ./cmd/api first
```

## Performance (k6)

`perf/run.sh` starts a fresh PostgreSQL 16 container per server × workload, migrates it, starts the server in test
mode, runs a k6 warm-up and a measured run, and samples CPU, connections and wait events. Two workloads: distinct
slots (successful booking throughput) and conflict-heavy (32 VUs racing for 4 slots; expected 409s counted apart from
unexpected errors). Results, hardware and bottlenecks: [docs/performance.md](docs/performance.md).

```bash
(cd node && npm ci)          # the Node server and the dbmate binary
perf/run.sh all all          # ~3 minutes; needs Docker, k6 and the Go toolchain
node perf/summarize.js       # writes perf/results/summary.md, checks k6 counts against the database rows
```

## Running the API (Node.js or Go)

`npm start` runs `src/http/main.ts` directly (Node 26 strips the TypeScript types; there is no build
step). The Go server is a binary: `cd go && go build -o bin/api ./cmd/api && ./bin/api`. Both read the
same environment variables with the same rules ([behavioral-contract §1.1](docs/behavioral-contract.md)):

| Variable | Required | Meaning |
|---|---|---|
| `APP_ENV` | yes | `test` enables `FIXED_NOW` and `TEST_AUTH_TOKENS`. Any other value is a normal run. |
| `PORT` | no, default `3000` | `0` picks a free port. Listens on `0.0.0.0`. |
| `DATABASE_URL` | yes | `postgres://…` or `postgresql://…`, port 1–65535 if given, at most one `sslmode` among libpq's values (checked at start-up); add `?sslmode=disable` for a local container. |
| `FIXED_NOW` | test mode only | RFC 3339 instant with offset; the clock always returns it. |
| `TEST_AUTH_TOKENS` | test mode only | JSON object `{"<token>": "<tenant uuid>"}`; the only authentication adapter in the MVP. |

Setting `FIXED_NOW` or `TEST_AUTH_TOKENS` without `APP_ENV=test` makes the process exit with code 1
before listening. Outside test mode every request is `401` (fail closed: real identity is out of
scope). Logs are JSON lines on stdout; "emails" are log lines (`confirmation requested …`).

```bash
# a throwaway database (any PostgreSQL 16 works; the tests never use this one)
docker run --rm -d --name btl-pg -e POSTGRES_PASSWORD=dev -p 55432:5432 postgres:16-alpine
export DATABASE_URL="postgres://postgres:dev@127.0.0.1:55432/postgres?sslmode=disable"
npm run db:migrate

APP_ENV=test PORT=3000 FIXED_NOW=2030-01-15T13:00:00Z \
TEST_AUTH_TOKENS='{"token-a":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","token-b":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}' \
npm start                    # or, from go/: ./bin/api (same variables)
```

Example requests (tenant A's token):

```bash
curl -s -X POST localhost:3000/appointments -H 'Authorization: Bearer token-a' -H 'Content-Type: application/json' \
  -d '{"doctor_id":"11111111-1111-4111-8111-111111111111","patient_id":"22222222-2222-4222-8222-222222222222","scheduled_at":"2030-01-15T14:00:00Z"}'
# 201 {"success":true,"data":{"id":"…","doctor_id":"1111…","patient_id":"2222…","scheduled_at":"2030-01-15T14:00:00.000Z","status":"scheduled"},"error":null}

curl -s localhost:3000/appointments/<id> -H 'Authorization: Bearer token-a'                          # 200
curl -s localhost:3000/doctors/11111111-1111-4111-8111-111111111111/appointments -H 'Authorization: Bearer token-a'  # 200, ascending
curl -s -X POST localhost:3000/appointments/<id>/cancel -H 'Authorization: Bearer token-a'           # 200, idempotent
curl -s localhost:3000/appointments/<id> -H 'Authorization: Bearer token-b'                          # 404, same body as an unknown id
```

Errors use the same envelope with a stable `error.code`
(`MALFORMED_REQUEST`, `VALIDATION_FAILED`, `SCHEDULED_AT_NOT_IN_FUTURE`, `SCHEDULED_AT_NOT_ALIGNED`,
`UNAUTHENTICATED`, `APPOINTMENT_NOT_FOUND`, `SLOT_UNAVAILABLE`, `INVALID_STATE_TRANSITION`,
`INTERNAL_ERROR`); see [behavioral-contract §5](docs/behavioral-contract.md).

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main`, on pull requests and on demand.
`ubuntu-latest` runners ship with Docker, which Testcontainers uses directly.

| Job | Steps |
|---|---|
| `node` | `npm ci`, typecheck, lint, unit, unit coverage thresholds (80%), integration, E2E, coverage over all of `src/` (lcov uploaded as the `node-coverage` artifact) |
| `go` | `go vet` (also the integration-tagged files), golangci-lint v2.15.0, unit, integration + E2E (`-tags=integration`), the same with `-race` |
| `conformance` | matrix `node` / `go`: `npm ci`, typecheck, the black-box suite against the real server process |

Node comes from `node/.nvmrc` and Go from `go/go.mod`; actions are pinned to major versions. Validate the
workflow locally with `actionlint` from the repository root.

**Status, honestly:** the workflow has passed actionlint, and every command it runs has passed in a fresh
`git clone` on macOS arm64 ([verification](docs/verification.md)). It has **not run on GitHub yet**: the
repository is local and agents may not push. The first remote run (and its link in the
[roadmap](docs/roadmap.md)) is pending a push by the author.

## Limitations (on purpose, or not yet done)

- **No real authentication.** The only adapter is the test-token table (`TEST_AUTH_TOKENS`, test mode only);
  outside test mode every request is `401` ([ADR-0003](docs/adr/0003-tenant-context-and-isolation.md)).
- **Notifications are log lines.** Best-effort after commit; a crash between commit and notify loses the notice
  (the outbox is the documented evolution, [ADR-0005](docs/adr/0005-best-effort-notification-after-commit.md)).
- **Fixed 15-minute slots only.** No variable-length overlap detection ([ADR-0008](docs/adr/0008-timestamp-and-slot-contract.md)).
- **The doctor's schedule is unbounded** (no pagination) and doctor/patient ids are not checked against
  any registry ([spec analysis G7, G13](docs/spec-analysis.md)).
- **`completed` is reachable only through fixtures**: no endpoint completes an appointment (G12).
- **Migrations are a separate step**; neither server migrates on startup.
- **Platforms verified:** the full suites on macOS arm64 (OrbStack). On linux-x64 (the CI runner's platform) only
  the dbmate binary has been run, in an amd64 container; the full suites on Linux wait for the first GitHub
  Actions run (see the CI status above).
- **Coverage blind spots:** the entry points (`node/src/http/main.ts`, `go/cmd/api`) run only in child
  processes, which v8 and `go test -cover` do not see; they are covered behaviorally by the process tests and
  the conformance suite.
- **Performance (k6, M8)** was measured on one laptop with client, servers and PostgreSQL co-located, 30 s per run,
  untuned PostgreSQL in a VM ([performance](docs/performance.md) §6): a comparison under identical conditions, not a
  capacity figure. Synthetic data only; not a production healthcare system.
