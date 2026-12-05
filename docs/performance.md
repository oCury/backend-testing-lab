# Performance exercise (M8, FR10)

> Measured, not asserted (testing-strategy §1). Every number below comes from a k6 run executed on
> 2026-12-05; nothing is estimated, and there are no targets. The small per-run artifacts (k6 summary
> JSON and console output, `.samples.tsv`, `.run.env`) are committed under `perf/results/`; the server
> logs (up to ~360 MB each) are not. Two passages rest on evidence that was **not** kept, and say so:
> the earlier run of §4.5 and the failure evidence of §5 item 4. One
> laptop ran the load generator, both servers and PostgreSQL, so read the numbers as a comparison under
> identical conditions, not as capacity figures for a real deployment.

## 1. What was measured

Two synthetic workloads (spec §10 "Performance exercise"), each run against the Node server and the Go
server with identical k6 settings:

| Workload | Script | What every iteration does | Expected answers |
|---|---|---|---|
| **distinct-slots** | `perf/distinct-slots.js` | `POST /appointments` for a (tenant, doctor, slot) key no other iteration uses: iteration *n* books slot *n* of a 15-minute grid starting 2070-01-01 (warm-up: 2040-01-01), tenants alternate | `201` only. A `409` would mean the workload repeated a slot, so it counts as **unexpected** |
| **conflict-heavy** | `perf/conflict-heavy.js` | `POST /appointments` on one of **4** keys (2 slots × 2 tenants), so ~8 of the 32 VUs race for each slot. The winner (`201`) cancels at once (`POST /appointments/{id}/cancel`), which frees the slot and keeps the race going | `201` + `200` (winner), `409 SLOT_UNAVAILABLE` (losers: **expected conflicts**, counted apart). Anything else is **unexpected** |

Both use two tenants with test tokens (`APP_ENV=test`, `TEST_AUTH_TOKENS`), and `FIXED_NOW=2030-01-15T13:00:00Z`.
Outcomes are classified by `perf/lib/workload.js` (unit-tested with `node --test perf/lib/`) into the k6 counters
`bookings_created`, `expected_conflicts`, `cancellations` and `unexpected_errors`; latency is split by outcome
into the trends `create_201_duration`, `create_409_duration` and `cancel_200_duration`. The threshold
`unexpected_errors: count==0` makes k6 exit 99 on a single unexpected answer, and `perf/run.sh` stops there.

After every run, `perf/summarize.js` cross-checks k6's client-side counts against the rows PostgreSQL holds
(distinct-slots: scheduled rows = bookings of warm-up + measured run; conflict-heavy: cancelled rows =
cancellations, no row left scheduled) and the server log (no `"level":"error"` line). All four runs passed.

## 2. Environment

| Item | Value (how it was read) |
|---|---|
| Machine | `Mac17,3` (`sysctl hw.model`), Apple M5 (`machdep.cpu.brand_string`), 10 cores = 4 performance + 6 efficiency (`hw.perflevel0/1.physicalcpu`), 16 GiB RAM (`hw.memsize` = 17179869184) |
| OS | macOS 27.0.1, build 26A434 (`sw_vers`) |
| Docker | OrbStack, Docker Engine 29.8.2, linux/arm64 VM with 10 CPUs and 8392671232 bytes of memory (`docker info`) |
| PostgreSQL | 16.13 (`postgres --version`), image `postgres:16-alpine` (`4e6e670bb069`), **untuned image defaults**: `shared_buffers` 16384 × 8kB, `max_connections` 100, `synchronous_commit` on, `fsync` on, `wal_sync_method` fdatasync, `commit_delay` 0, `log_min_error_statement` error (read from `pg_settings`) |
| Node server | Node v26.13.0, Fastify 5.12.8, pg 8.23.1 (pg-pool 3.14.0); one process, started as `node node/src/http/main.ts` |
| Go server | go1.27.4 darwin/arm64, pgx v5.13.0; binary built by `go build ./cmd/api`; `GOMAXPROCS` left at its default |
| Load generator | k6 v2.4.0 (go1.27.4, darwin/arm64) |
| Placement | k6 and both servers on the macOS host; PostgreSQL in the OrbStack VM, published on `127.0.0.1:<random port>` |

**Connection pools (both 10):** Node's `pg.Pool` keeps the library default `max` = 10 (`pg-pool/index.js`:
`this.options.max || … || 10`); Go's `pgxpool` default `MaxConns` is the greater of 4 and `runtime.NumCPU()`
(`pgxpool/pool.go`), and `NumCPU` is 10 here. Neither server sets a pool size. The `DB sessions opened` column
below (from `pg_stat_database.sessions`, minus the sessions that existed after migrating) shows each server
opened exactly 10 connections over warm-up + measured run.

## 3. k6 configuration (identical for every server × workload)

| Setting | Value |
|---|---|
| Executor | `constant-vus` (closed model: each VU sends its next request when the previous answer arrives, **no think time**) |
| VUs | 32 |
| Warm-up | a separate 10 s k6 run against the same server and database, on its own slot window (results kept, not reported) |
| Measured run | 30 s, `gracefulStop` 10 s |
| Trend stats | avg, min, med, p(90), p(95), p(99), max, count |
| Threshold | `unexpected_errors: ['count==0']` |
| Database | a **fresh** PostgreSQL container per server × workload (4 containers), migrated with dbmate before the server starts |

Reproduce with `perf/run.sh all all` (then `node perf/summarize.js`); [§7](#7-how-to-run) lists the requirements.

## 4. Results (final run, 2026-12-05 22:01:43Z – 22:04:42Z)

Copied from `perf/results/summary.md`, which `node perf/summarize.js` generated from the raw k6 summaries.

### 4.1 Throughput, latency and outcomes (measured 30 s)

| Server | Workload | RPS (all requests) | p50 / p95 / p99 ms (all requests) | Successful bookings | Expected conflicts (409) | Cancellations (200) | Unexpected errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| node | distinct-slots | 8749.0 | 3.34 / 4.39 / 9.09 | 262496 (8749.0/s) | 0 | 0 | 0 |
| node | conflict-heavy | 10226.7 | 2.92 / 4.43 / 5.53 | 27508 (916.8/s) | 251825 | 27508 | 0 |
| go | distinct-slots | 7482.8 | 3.46 / 5.25 / 24.82 | 224509 (7482.8/s) | 0 | 0 | 0 |
| go | conflict-heavy | 7388.2 | 4.03 / 5.76 / 6.68 | 21538 (717.8/s) | 178612 | 21538 | 0 |

### 4.2 Latency by outcome, p50 / p95 / p99 ms

| Server | Workload | create → 201 | create → 409 | cancel → 200 |
| --- | --- | --- | --- | --- |
| node | distinct-slots | 3.34 / 4.39 / 9.09 | — | — |
| node | conflict-heavy | 3.78 / 4.99 / 6.31 | 2.84 / 4.31 / 5.43 | 3.01 / 4.21 / 5.23 |
| go | distinct-slots | 3.46 / 5.25 / 24.82 | — | — |
| go | conflict-heavy | 5.23 / 6.44 / 7.47 | 3.91 / 5.54 / 6.50 | 4.27 / 5.30 / 6.17 |

### 4.3 Resources and integrity (measured 30 s)

CPU "cores" = CPU seconds used during the measured run ÷ its wall time: the server process (`ps -o time`), the
PostgreSQL container (cgroup `cpu.stat` `usage_usec`) and k6 (`/usr/bin/time`). Connection counts, lock waits and
`docker stats` CPU are samples taken every ~2 s (15 per run) from `pg_stat_activity`.

| Server | Workload | Server CPU (cores, avg) | DB CPU (cores, avg) | k6 CPU (cores, avg) | DB CPU % mean / max (sampled) | Max active DB conns | Max lock waits | DB sessions opened | Integrity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| node | distinct-slots | 0.51 | 0.66 | 1.15 | 68 / 73 | 10 | 0 | 10 | OK |
| node | conflict-heavy | 0.66 | 1.02 | 1.39 | 113 / 123 | 10 | 7 | 10 | OK |
| go | distinct-slots | 0.95 | 0.53 | 1.07 | 54 / 62 | 10 | 0 | 10 | OK |
| go | conflict-heavy | 1.37 | 0.96 | 1.17 | 104 / 114 | 8 | 5 | 10 | OK |

### 4.4 What active PostgreSQL backends were waiting on (sampled)

Each sample counts the measured database's active client backends by `wait_event_type:wait_event`
(`CPU:running` = active with no wait event); the column sums the 15 samples.

| Server | Workload | Samples | Top 4 wait events (summed backend count) |
| --- | --- | --- | --- |
| node | distinct-slots | 15 | LWLock:WALWrite 90, IO:WALSync 14, CPU:running 5, Client:ClientRead 2 |
| node | conflict-heavy | 15 | Lock:transactionid 50, LWLock:WALWrite 15, IO:WALSync 14, CPU:running 9 |
| go | distinct-slots | 15 | LWLock:WALWrite 117, IO:WALSync 13, CPU:running 4, Client:ClientRead 2 |
| go | conflict-heavy | 15 | Lock:transactionid 31, IO:WALSync 11, CPU:running 10, LWLock:WALWrite 9 |

### 4.5 Repeatability

The same four runs had been executed 6 minutes earlier (21:55:13Z – 21:58:13Z) with the same code and k6
settings; the only difference was the sampler (it did not yet record wait events or sessions). RPS then
(**no artifact of the earlier run survives**: a run writes `perf/results/<server>-<workload>.*`, so the
final run replaced its files; the "earlier" column was copied from its output at the time and cannot be
re-checked from the repository):

| Server | Workload | RPS, earlier run | RPS, final run | p99 ms earlier → final |
|---|---|---|---|---|
| node | distinct-slots | 8405.3 | 8749.0 | 16.43 → 9.09 |
| node | conflict-heavy | 9619.2 | 10226.7 | 10.27 → 5.53 |
| go | distinct-slots | 7596.9 | 7482.8 | 15.36 → 24.82 |
| go | conflict-heavy | 7466.6 | 7388.2 | 6.98 → 6.68 |

Throughput moved by up to ~6% between runs and p99 by up to ~2× (tails of a 30 s run on a laptop are
noisy). Differences of that size between Node and Go are **not** evidence that one is faster.

## 5. Observed bottlenecks

1. **Distinct slots are bound by the synchronous WAL flush of each commit, not by CPU.** During the measured
   run all 10 pooled connections were active (max active = pool size) while the server used ≤ 1 core, PostgreSQL
   ≤ 0.66 core and k6 ~1.1 cores of the 10 available. The active backends were almost always waiting on
   `LWLock:WALWrite` (waiting for another backend's WAL flush) or `IO:WALSync` (the flush itself), and rarely
   running. **Diagnostic check** (not part of the reported table): the same distinct-slots run with
   `POSTGRES_ARGS="-c synchronous_commit=off"` (`RESULTS_TAG=diag-async-commit`, 22:04:52Z – 22:06:26Z):

   | Server | RPS | create → 201 p50 / p95 / p99 ms | Server / DB / k6 CPU (cores) | Top waits |
   |---|---|---|---|---|
   | node | 21462.5 | 1.34 / 2.00 / 2.54 | 0.98 / 1.64 / 2.60 | CPU:running 21, Client:ClientRead 5 |
   | go | 22297.6 | 1.30 / 1.90 / 2.54 | 2.49 / 1.24 / 2.72 | CPU:running 8, Client:ClientRead 1 |

   Throughput rose 2.5–3× and the WAL waits disappeared, so the per-commit flush (fdatasync inside OrbStack's
   Linux VM) is what limits the default configuration. `synchronous_commit=off` can lose the last commits on a
   crash; it is a diagnostic here, not a recommendation. A larger pool was not tried.
2. **Conflict-heavy: losers wait for the winner's transaction.** `Lock:transactionid` is the top wait: a
   concurrent `INSERT` on the same key of the partial unique index waits until the first inserter commits or
   rolls back, then gets `23505` → `409` (ADR-0002 at work). A `409` needs no commit flush, which is why its
   latency is below a `201`'s and why Node's total RPS is higher here than with distinct slots.
3. **Node's single event loop is not the limit at this load, but it is close to it without the WAL
   bottleneck.** Node used 0.51–0.66 core in the reported runs and 0.98 core at ~21.5k RPS with asynchronous
   commit, i.e. one busy thread. Go used about twice Node's CPU for the same or lower throughput (0.95 vs
   0.51 core with distinct slots; 2.49 vs 0.98 with asynchronous commit) and was slower in conflict-heavy
   (7388 vs 10227 RPS; create → 201 p50 5.23 vs 3.78 ms). **The cause was not investigated** (candidates
   would be pgx's prepared-statement round trips, logging, or scheduling across 10 Ps); it is recorded as an
   observation only.
4. **A real defect found by this exercise, and fixed (Node).** (The failing run's files were replaced by
   later runs with the same names, so the 787 / 16241 / `EADDRNOTAVAIL` figures below were read from its
   output at the time and **cannot be re-checked from the repository**; the mutation-check figures can:
   `perf/results/mut-no-reuse-node-conflict-heavy.*`.) The first conflict-heavy run against Node
   failed its warm-up: k6 saw `500 INTERNAL_ERROR`, the server log had 787 `"level":"error"` lines, and
   the ones inspected read `connect EADDRNOTAVAIL 127.0.0.1:32778` (thrown inside pg-pool's `connect`). `netstat` showed 16241 sockets in `TIME_WAIT` towards the
   database port. Cause: pg-pool's `pool.query()` passes the query error to `client.release(err)`, and
   pg-pool **destroys** a client released with an error, so every expected `23505` cost a new TCP
   connection and PostgreSQL backend until the host ran out of ephemeral ports (49152–65535). Fix:
   `reusingPoolQueries(pool)` in `node/src/infrastructure/postgres-pool.ts` returns a client to the pool
   after an `ERROR`-severity server error (the session stays usable) and still discards it after a `FATAL`
   error or a network failure; the composition root wires it. It is covered by
   `tests/integration/pool-connection-reuse.test.ts` and `tests/e2e/connection-reuse.test.ts`. With the
   fix removed again (mutation check, 4 s measured run), the server opened **10154** database sessions
   and served 1996.1 RPS; with it, every run opened 10. The Go server never had the problem: pgx keeps
   the connection after a `PgError` (10 sessions per run).

## 6. Caveats

- **One laptop, co-located.** k6 used 1.1–1.4 cores (2.6–2.7 in the asynchronous-commit check) on the same
  machine as the server and PostgreSQL; the Apple M5 mixes performance and efficiency cores, and the OS
  decides where each thread runs. Requests cross the macOS ↔ OrbStack VM boundary through a published port.
- **Closed model, no think time.** 32 VUs measure throughput at a fixed concurrency of 32. They do not show
  latency at a given arrival rate or where latency starts to climb; a ramp or an arrival-rate executor
  would be the next experiment.
- **Short runs, few repetitions.** One 30 s measured run per cell in the final set (plus one earlier set for
  repeatability, §4.5). p99 and max are sensitive to single pauses (max was 175–377 ms in the final runs).
- **The data grows during a run.** Distinct slots inserted ~315k–358k rows per run (warm-up + measured) into
  a table that started empty; conflict-heavy left ~29k–37k cancelled rows. Steady-state behavior on a large
  table is not measured.
- **Logging is part of the cost.** Both servers write one JSON log line per notification (the email
  stand-in) to a file, and PostgreSQL logs every unique violation (`log_min_error_statement` = error) in
  conflict-heavy. Neither cost was measured separately.
- **The sampler adds a little load** (`docker stats` and one `psql` query on the `postgres` database every ~2 s).
- **Untuned PostgreSQL** in a container on a laptop SSD inside a VM; a server-class disk and tuned WAL
  settings would change the commit-bound numbers the most.
- **Synthetic data, synthetic tenants**, `FIXED_NOW`; no TLS, no real authentication.

## 7. How to run

Requirements: Docker, k6, `npm ci` in `node/` (the Node server and the dbmate binary), the Go toolchain for the
Go server. The script never touches a local PostgreSQL: each run starts its own container on a random host
port and stops it afterwards.

```bash
perf/run.sh all all            # 4 runs: node|go × distinct-slots|conflict-heavy (~3 minutes)
node perf/summarize.js         # perf/results/summary.md; exit 1 if an integrity check fails
perf/run.sh go conflict-heavy  # one cell
VUS=8 WARMUP_DURATION=2s DURATION=5s perf/run.sh all all              # a quick smoke run
RESULTS_TAG=diag POSTGRES_ARGS="-c synchronous_commit=off" perf/run.sh all distinct-slots  # diagnostics
node --test perf/lib/          # unit tests of the workload and summary helpers (also in CI)
```

Raw outputs per cell in `perf/results/`: `<server>-<workload>.{warmup,measured}.json`
(k6 `--summary-export`), `.k6.txt` (k6 console), `.k6-time.txt`, `.samples.tsv`, `.run.env` (CPU seconds, row
counts, sessions, k6 exit code), all committed, and `.server.log` (git-ignored: hundreds of MB). A new run
with the same tag overwrites the files of the previous one.
