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
| M5–M8 | Not started. See [roadmap](docs/roadmap.md). |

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
| HTTP | Fastify 5 | `net/http` (Go 1.22+ patterns) |
| DB | PostgreSQL 16, `pg` | PostgreSQL 16, `pgx/v5` |
| Tests | Vitest, `@testcontainers/postgresql` | `testing`, `testcontainers-go` |
| Migrations | shared `db/migrations` (plain SQL) | same files |
| CI | GitHub Actions | GitHub Actions |

## Prerequisites

- Node.js 26 (LTS) and npm
- Docker (required for integration and E2E tests; there is **no** in-memory fallback)
- Go ≥ 1.22 (from milestone M6)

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
npm run test:coverage:all  # unit + integration, v8 coverage of all of src/
```

Migrations live in `db/migrations` (plain SQL, shared by both implementations) and are applied with
[dbmate](https://github.com/amacneil/dbmate), installed as an npm dev dependency:
`npx dbmate --url "postgres://…?sslmode=disable" --migrations-dir ../db/migrations migrate`.

`npm run test:e2e` arrives with M5, together with example requests for the HTTP API.
