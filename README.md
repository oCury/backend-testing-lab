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
| M7–M8 | Not started (CI, k6). See [roadmap](docs/roadmap.md). |

## Documentation (reading order)

1. [Specification](docs/spec/capstone-spec.md): the original requirements (verbatim).
2. [Specification analysis](docs/spec-analysis.md): the four hard problems, 17 gaps and how each is resolved.
3. [Behavioral contract](docs/behavioral-contract.md): what both implementations must do, exactly.
4. [Architecture](docs/architecture.md): layers, ports, request flows, data model, Node ↔ Go mapping.
5. [Testing strategy](docs/testing-strategy.md): levels, test doubles, concurrency proofs, what coverage does not prove.
6. [Architecture Decision Records](docs/adr/README.md): ten decisions, each with alternatives and a 30-second interview answer.
7. [Interview guide](docs/interview-guide.md): the spec's questions plus the follow-ups interviewers ask.
8. [Glossary](docs/glossary.md) · [Roadmap](docs/roadmap.md) · [TDD log](docs/tdd-log.md)

## Stack

| | Node.js | Go |
|---|---|---|
| HTTP | Fastify 5, zod 4 | `net/http` (Go 1.22+ patterns) |
| DB | PostgreSQL 16, `pg` | PostgreSQL 16, `pgx/v5` |
| Tests | Vitest, `@testcontainers/postgresql` | `testing`, `testcontainers-go` |
| Migrations | shared `db/migrations` (plain SQL) | same files |
| CI | GitHub Actions | GitHub Actions |

## Prerequisites

- Node.js 26 (LTS) and npm
- Docker (required for integration and E2E tests; there is **no** in-memory fallback)
- Go 1.27 (`go/go.mod`; built and tested with 1.27.4) and, for linting, golangci-lint 2.x (`brew install golangci-lint`)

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

## Running the API (Node.js or Go)

`npm start` runs `src/http/main.ts` directly (Node 26 strips the TypeScript types; there is no build
step). The Go server is a binary: `cd go && go build -o bin/api ./cmd/api && ./bin/api`. Both read the
same environment variables with the same rules ([behavioral-contract §1.1](docs/behavioral-contract.md)):

| Variable | Required | Meaning |
|---|---|---|
| `APP_ENV` | yes | `test` enables `FIXED_NOW` and `TEST_AUTH_TOKENS`. Any other value is a normal run. |
| `PORT` | no, default `3000` | `0` picks a free port. Listens on `0.0.0.0`. |
| `DATABASE_URL` | yes | `postgres://…`; add `?sslmode=disable` for a local container. |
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
