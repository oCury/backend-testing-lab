# Verification: clean checkout (M7)

> Real output only. Every number below was copied from a command run on 2026-12-05. Nothing here
> is a GitHub Actions result: the repository is local, agents may not `git push`, so the **first
> remote CI run is pending a push by the author**. When it exists, its link goes in the
> [roadmap](roadmap.md) M7 row.

## 1. What was verified

1. The workflow file ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) is valid: `actionlint`.
2. Every command the workflow runs passes in a **fresh `git clone`** of the committed repository, with
   **empty** npm, Go module, Go build and golangci-lint caches, so nothing from the working copy
   (installed `node_modules`, cached test results, local edits) can leak in.
3. dbmate's npm binary works on **linux-x64**, the CI runner's platform (D3 / ADR-0007).

## 2. Clean-clone run

Environment: macOS arm64, node v26.13.0, npm 11.20.0, go1.27.4, golangci-lint 2.15.0, actionlint 1.7.12
(shellcheck 0.12.0), Docker (OrbStack) server 29.8.2 linux/arm64. Started 2026-12-05T21:34:41Z, finished
21:37:00Z (about 2 min 20 s for everything).

```bash
BASE=$(mktemp -d /private/tmp/claude-501/btl-clean-XXXXXX)
export npm_config_cache=$BASE/npm-cache GOMODCACHE=$BASE/gomodcache GOCACHE=$BASE/gocache GOLANGCI_LINT_CACHE=$BASE/golangci-cache
git clone /Users/andrecury/Projetos/backend-testing-lab $BASE/repo     # HEAD: 450f79b ci: GitHub Actions workflow …
```

Each step ran from the clone, without pipes (exit codes are the commands' own):

| # | Directory | Command | Exit | Result (excerpt) |
|---|---|---|---|---|
| 1 | repo | `actionlint` | 0 | no findings |
| 2 | node | `npm ci` | 0 | `added 375 packages, and audited 376 packages in 7s` |
| 3 | node | `npm run typecheck` | 0 | `tsc --noEmit` |
| 4 | node | `npm run lint` | 0 | `eslint .` |
| 5 | node | `npm run test:unit` | 0 | `Test Files  16 passed (16)` · `Tests  171 passed (171)` |
| 6 | node | `npm run test:coverage` | 0 | domain + application: Statements 100% (52/52), Branches 100% (15/15), Functions 100% (20/20), Lines 100% (52/52) |
| 7 | node | `npm run test:integration` | 0 | `Test Files  4 passed (4)` · `Tests  36 passed (36)` |
| 8 | node | `npm run test:e2e` | 0 | `Test Files  6 passed (6)` · `Tests  26 passed (26)` |
| 9 | node | `npm run test:coverage:all -- --coverage.reporter=text-summary --coverage.reporter=lcov` | 0 | `Test Files  26 passed (26)` · `Tests  233 passed (233)`; all of `src/`: Statements 90.73% (284/313), Branches 92.53% (124/134), Functions 95% (95/100), Lines 90.9% (280/308); `coverage/lcov.info` + `coverage/lcov-report/` written |
| 10 | go | `go mod download` | 0 | |
| 11 | go | `go vet ./...` | 0 | |
| 12 | go | `go vet -tags=integration ./...` | 0 | |
| 13 | go | `golangci-lint run ./...` | 0 | `0 issues.` |
| 14 | go | `go test -count=1 ./...` | 0 | 8 packages `ok` (`cmd/api [no test files]`) |
| 15 | go | `go test -count=1 -tags=integration ./...` | 0 | `ok …/internal/infrastructure/postgres 4.514s` · `ok …/internal/server 5.655s` (+ 6 unit packages `ok`) |
| 16 | go | `go test -race -count=1 -tags=integration ./...` | 0 | `ok …/postgres 4.764s` · `ok …/server 5.755s`; no `DATA RACE` in the output |
| 17 | go | `go test -count=1 -tags=integration -json ./...` | 0 | 303 `pass` events for tests + subtests, 0 `fail`, 0 `skip` |
| 18 | conformance | `npm ci` | 0 | `added 225 packages, and audited 226 packages in 3s` |
| 19 | conformance | `npm run typecheck` | 0 | |
| 20 | conformance | `npm run conformance:node` | 0 | `Test Files  7 passed (7)` · `Tests  107 passed (107)` |
| 21 | conformance | `npm run conformance:go` | 0 | `Test Files  7 passed (7)` · `Tests  107 passed (107)` |

Totals: Node 233 tests (171 unit + 36 integration + 26 E2E); Go 303 tests + subtests (unit + integration + E2E);
conformance 107 tests against each server.

Expected noise in the logs, not failures: npm 11 lists install scripts awaiting approval (`ssh2`, `cpu-features`,
`protobufjs`, `fsevents`; none is needed) and an "npm update available" notice; Testcontainers' Ryuk container
stays up briefly after a run.

## 3. dbmate on linux-x64 (the CI runner's platform)

An amd64 container on a private Docker network (no published ports; the host's PostgreSQL is never touched),
using the committed `conformance/` and `db/` from the clean clone (`git archive HEAD conformance db`):

```bash
docker network create btl-m7-net
docker run -d --rm --name btl-m7-pg --network btl-m7-net -e POSTGRES_PASSWORD=… postgres:16-alpine
docker run --rm --platform linux/amd64 --network btl-m7-net -v <archive>:/src:ro node:26-bookworm-slim bash -c '
  cp -r /src /w && cd /w/conformance && npm ci
  ls node_modules/@dbmate                      # → linux-x64
  npx dbmate --version                         # → dbmate version 2.38.2
  URL="postgres://postgres:…@btl-m7-pg:5432/postgres?sslmode=disable"
  npx dbmate --url "$URL" --wait --migrations-dir ../db/migrations --no-dump-schema migrate    # → Applied: 20261205200623_create_appointments.sql
  npx dbmate --url "$URL" --migrations-dir ../db/migrations --no-dump-schema status            # → Applied: 1 · Pending: 0
  npx dbmate --url "$URL" --migrations-dir ../db/migrations --no-dump-schema rollback          # → Rolled back: …
  npx dbmate --url "$URL" --migrations-dir ../db/migrations --no-dump-schema migrate           # → Applied: …
'
docker exec btl-m7-pg psql -U postgres -tAc "SELECT indexdef FROM pg_indexes WHERE indexname = 'unique_active_appointment'"
# → CREATE UNIQUE INDEX unique_active_appointment ON public.appointments USING btree (tenant_id, doctor_id, scheduled_at)
#   WHERE ((status)::text = 'scheduled'::text)
```

Container: `uname -m: x86_64`, node v26.14.0, npm 11.21.3; exit 0. The lockfile written on macOS records every
platform's optional `@dbmate/*` package, so `npm ci` on Linux picks `@dbmate/linux-x64`. Go applies migrations
through dbmate's Go library, compiled into the test binary, so it has no per-platform binary.

## 4. The workflow linter catches real mistakes (mutation check)

| Mutation in `ci.yml` | `actionlint` output | Restored |
|---|---|---|
| `${{ matrix.target }}` → `${{ matrix.targt }}` in the conformance step | exit 1: `property "targt" is not defined in object type {target: string} [expression]` | Yes, `cmp` identical, `actionlint` exit 0 |
| `run: go mod download` → `run: cd $GITHUB_WORKSPACE/go && ls *.mod` | exit 1: `shellcheck reported issue in this script: SC2035 …` and `SC2086:info:1:4: Double quote to prevent globbing and word splitting` | Yes, `cmp` identical, `actionlint` exit 0 |

## 5. What is still not verified

- **A real GitHub Actions run.** Not possible without a push. Things only that run can prove: that
  `actions/*@v7` and `golangci/golangci-lint-action@v9` resolve and accept the inputs used (the inputs were
  checked against each action's `action.yml` at those tags), that `setup-node` resolves `26` and `setup-go`
  resolves `1.27` from `go.mod`, the npm/Go caches, Testcontainers on the runner's Docker, and timing under the
  runner's CPU (the barrier tests have a 5 s deadline, never a sleep).
- **Linux for the full suites.** Only the dbmate binary was run on linux-x64; the Node, Go and conformance suites ran
  on macOS arm64 (with PostgreSQL in linux/arm64 containers).
