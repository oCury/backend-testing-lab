#!/usr/bin/env bash
# M8 / FR10 performance exercise. For each server × workload: a fresh postgres:16-alpine container
# on a random host port, the shared migrations (dbmate), the server with APP_ENV=test on an
# ephemeral port, a k6 warm-up run, then the measured k6 run while resources are sampled.
#
# Usage: perf/run.sh [node|go|all] [distinct-slots|conflict-heavy|all]
# Tunables (same for every server): VUS (32), WARMUP_DURATION (10s), DURATION (30s).
# Diagnostics only: POSTGRES_ARGS (extra `postgres` flags, e.g. "-c synchronous_commit=off") and
# RESULTS_TAG (prefix for the result files, so a diagnostic run never overwrites the reported one).
# Needs: Docker, k6, `npm ci` in node/ (Node server + dbmate), the Go toolchain for the Go server.
set -euo pipefail
export LC_ALL=C # ps prints decimals with a comma in some locales

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PERF="$ROOT/perf"
RESULTS="$PERF/results"
DBMATE="$ROOT/node/node_modules/.bin/dbmate"
GO_BINARY="$ROOT/go/bin/api"
POSTGRES_IMAGE="postgres:16-alpine"
DB_NAME="perf"
DB_PASSWORD="perf" # password of a disposable, loopback-only container; not a secret
FIXED_NOW="2030-01-15T13:00:00Z"
# Must match TENANTS in perf/lib/workload.js. Opaque test tokens, honored only with APP_ENV=test.
TEST_AUTH_TOKENS='{"perf-token-a":"0a000000-0000-4000-8000-000000000001","perf-token-b":"0b000000-0000-4000-8000-000000000002"}'
VUS="${VUS:-32}"
WARMUP_DURATION="${WARMUP_DURATION:-10s}"
DURATION="${DURATION:-30s}"
POSTGRES_ARGS="${POSTGRES_ARGS:-}"
RESULTS_TAG="${RESULTS_TAG:-}"
READY_POLLS=300 # × 0.1 s = 30 s for the server to log "server listening"
SESSION_END_POLLS=50 # × 0.1 s = 5 s for the server's backends to exit after the server stopped
DB_WAIT_TIMEOUT="60s"

container_id=""
server_pid=""
sampler_pid=""

log() { printf '[perf %s] %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
fail() { log "ERROR: $*"; exit 1; }

cleanup() {
  if [[ -n "$sampler_pid" ]]; then kill "$sampler_pid" 2>/dev/null || true; wait "$sampler_pid" 2>/dev/null || true; fi
  if [[ -n "$server_pid" ]]; then kill -TERM "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi
  if [[ -n "$container_id" ]]; then docker stop "$container_id" >/dev/null 2>&1 || true; fi
  sampler_pid="" server_pid="" container_id=""
}
trap cleanup EXIT

# psql_at <database> <sql>. Monitoring queries use the `postgres` database, so they never count as
# sessions of the measured database.
psql_at() { docker exec "$container_id" psql -U postgres -d "$1" -At -F $'\t' -c "$2"; }

database_sessions() { psql_at postgres "SELECT sessions FROM pg_stat_database WHERE datname = '$DB_NAME'"; }

start_database() {
  container_id="$(docker run -d --rm --label btl-perf=1 -e POSTGRES_PASSWORD="$DB_PASSWORD" \
    -e POSTGRES_DB="$DB_NAME" -p 127.0.0.1::5432 "$POSTGRES_IMAGE" ${POSTGRES_ARGS:+postgres $POSTGRES_ARGS})"
  local host_port
  host_port="$(docker port "$container_id" 5432/tcp | head -n 1 | awk -F: '{ print $NF }')"
  [[ -n "$host_port" ]] || fail "no host port published for container $container_id"
  database_url="postgres://postgres:${DB_PASSWORD}@127.0.0.1:${host_port}/${DB_NAME}?sslmode=disable"
  DATABASE_URL="$database_url" "$DBMATE" --wait --wait-timeout "$DB_WAIT_TIMEOUT" \
    --migrations-dir "$ROOT/db/migrations" --no-dump-schema migrate >&2
  baseline_sessions="$(database_sessions)"
  log "postgres ${container_id:0:12} on 127.0.0.1:${host_port}, migrations applied${POSTGRES_ARGS:+, args: $POSTGRES_ARGS}"
}

start_server() {
  local target="$1" server_log="$2" command
  case "$target" in
    node) command=(node "$ROOT/node/src/http/main.ts") ;;
    go) command=("$GO_BINARY") ;;
    *) fail "unknown target '$target' (node|go)" ;;
  esac
  env -i PATH="$PATH" APP_ENV=test PORT=0 DATABASE_URL="$database_url" FIXED_NOW="$FIXED_NOW" \
    TEST_AUTH_TOKENS="$TEST_AUTH_TOKENS" "${command[@]}" >"$server_log" 2>"$server_log.stderr" &
  server_pid=$!
  server_port=""
  for ((poll = 0; poll < READY_POLLS; poll++)); do
    server_port="$(awk '/"server listening"/ { if (match($0, /"port":[0-9]+/)) { print substr($0, RSTART + 7, RLENGTH - 7); exit } }' "$server_log")"
    [[ -n "$server_port" ]] && break
    kill -0 "$server_pid" 2>/dev/null || fail "$target server exited: $(cat "$server_log.stderr")"
    sleep 0.1
  done
  [[ -n "$server_port" ]] || fail "$target server did not log 'server listening' in time"
  log "$target server pid $server_pid on 127.0.0.1:$server_port"
}

# Process CPU time in seconds (macOS `ps -o time=` prints [H:]MM:SS.ss).
process_cpu_seconds() {
  ps -o time= -p "$1" | awk '{ n = split($1, p, ":"); s = 0; for (i = 1; i <= n; i++) s = s * 60 + p[i]; print s }'
}

database_cpu_seconds() {
  docker exec "$container_id" awk '/^usage_usec/ { print $2 / 1000000 }' /sys/fs/cgroup/cpu.stat
}

# Client backends of the measured database: counts by state, Lock waits, and what each active one
# waits on ("CPU:running" = active with no wait event), as "Type:Event=n;…".
SAMPLE_SQL="WITH app AS (SELECT state, wait_event_type, wait_event FROM pg_stat_activity
  WHERE datname = '$DB_NAME' AND backend_type = 'client backend')
SELECT count(*) FILTER (WHERE state = 'active'), count(*) FILTER (WHERE state = 'idle'),
  count(*) FILTER (WHERE wait_event_type = 'Lock'),
  coalesce((SELECT string_agg(event || '=' || n, ';' ORDER BY n DESC) FROM (SELECT coalesce(wait_event_type || ':' || wait_event,
    'CPU:running') AS event, count(*) AS n FROM app WHERE state = 'active' GROUP BY 1) w), '')
FROM app"

# One row per ~1-2 s (docker stats --no-stream itself takes about a second to measure CPU).
sample_resources() {
  local out="$1" started=$SECONDS
  printf 'elapsed_s\tdb_cpu_pct\tdb_conn_active\tdb_conn_idle\tdb_lock_waits\tdb_wait_events\n' >"$out"
  while true; do
    local cpu activity
    cpu="$(docker stats --no-stream --format '{{.CPUPerc}}' "$container_id" | tr -d '%')"
    activity="$(psql_at postgres "$SAMPLE_SQL")"
    printf '%s\t%s\t%s\n' "$((SECONDS - started))" "$cpu" "$activity" >>"$out"
  done
}

# k6 runs under /usr/bin/time so the client's own CPU use is on record (client and server share the laptop).
run_k6() {
  local workload="$1" phase="$2" duration="$3" prefix="$4"
  /usr/bin/time -p -o "$prefix.$phase.k6-time.txt" k6 run --quiet --no-color -e BASE_URL="http://127.0.0.1:$server_port" -e PHASE="$phase" \
    -e VUS="$VUS" -e DURATION="$duration" --summary-export "$prefix.$phase.json" \
    "$PERF/$workload.js" 2>&1 | tee "$prefix.$phase.k6.txt"
}

measure() {
  local target="$1" workload="$2" prefix="$3" server_cpu_0 db_cpu_0 wall_0
  server_cpu_0="$(process_cpu_seconds "$server_pid")"
  db_cpu_0="$(database_cpu_seconds)"
  wall_0="$(date +%s)"
  sample_resources "$prefix.samples.tsv" &
  sampler_pid=$!
  local status=0
  run_k6 "$workload" measured "$DURATION" "$prefix" || status=$?
  kill "$sampler_pid" 2>/dev/null || true; wait "$sampler_pid" 2>/dev/null || true; sampler_pid=""
  {
    printf 'target=%s\nworkload=%s\nvus=%s\nwarmup=%s\nduration=%s\n' "$target" "$workload" "$VUS" "$WARMUP_DURATION" "$DURATION"
    printf 'wall_s=%s\n' "$(($(date +%s) - wall_0))"
    printf 'server_cpu_s=%s\n' "$(awk -v a="$server_cpu_0" -v b="$(process_cpu_seconds "$server_pid")" 'BEGIN { print b - a }')"
    printf 'db_cpu_s=%s\n' "$(awk -v a="$db_cpu_0" -v b="$(database_cpu_seconds)" 'BEGIN { print b - a }')"
    awk '/^real/ { print "k6_real_s=" $2 } /^user/ { print "k6_user_s=" $2 } /^sys/ { print "k6_sys_s=" $2 }' "$prefix.measured.k6-time.txt"
    printf 'k6_exit=%s\n' "$status"
  } >"$prefix.run.env"
  return "$status"
}

stop_server() {
  kill -TERM "$server_pid" 2>/dev/null || true
  wait "$server_pid" 2>/dev/null || true
  server_pid=""
  local poll
  for ((poll = 0; poll < SESSION_END_POLLS; poll++)); do
    [[ "$(psql_at postgres "SELECT count(*) FROM pg_stat_activity WHERE datname = '$DB_NAME'")" == 0 ]] && return 0
    sleep 0.1
  done
  log "warning: server backends still connected 5 s after the server stopped"
}

# Called after stop_server: an ended backend has flushed its statistics, so `sessions` is exact.
record_database_state() {
  local prefix="$1" server_log="$2"
  {
    printf 'db_sessions=%s\n' "$(($(database_sessions) - baseline_sessions))"
    psql_at "$DB_NAME" "SELECT status, count(*) FROM appointments GROUP BY status ORDER BY status" | awk -F '\t' '{ print "rows_" $1 "=" $2 }'
    printf 'server_error_lines=%s\n' "$(grep -c '"level":"error"' "$server_log" || true)"
    printf 'server_log_lines=%s\n' "$(wc -l <"$server_log" | tr -d ' ')"
  } >>"$prefix.run.env"
}

run_one() {
  local target="$1" workload="$2" prefix="$RESULTS/${RESULTS_TAG:+$RESULTS_TAG-}$1-$2"
  log "=== $target × $workload: VUS=$VUS warm-up=$WARMUP_DURATION measured=$DURATION ==="
  start_database
  start_server "$target" "$prefix.server.log"
  local status=0
  run_k6 "$workload" warmup "$WARMUP_DURATION" "$prefix" >/dev/null || status=$?
  [[ "$status" -eq 0 ]] || fail "$target × $workload warm-up: k6 exited $status (see $prefix.warmup.k6.txt)"
  measure "$target" "$workload" "$prefix" || status=$?
  stop_server
  record_database_state "$prefix" "$prefix.server.log"
  cleanup
  [[ "$status" -eq 0 ]] || fail "$target × $workload: k6 exited $status (see $prefix.measured.k6.txt)"
}

main() {
  local targets=("${1:-all}") workloads=("${2:-all}")
  [[ "${targets[0]}" == all ]] && targets=(node go)
  [[ "${workloads[0]}" == all ]] && workloads=(distinct-slots conflict-heavy)
  mkdir -p "$RESULTS"
  if [[ " ${targets[*]} " == *" go "* ]]; then (cd "$ROOT/go" && go build -o "$GO_BINARY" ./cmd/api); fi
  for target in "${targets[@]}"; do
    for workload in "${workloads[@]}"; do run_one "$target" "$workload"; done
  done
  log "done; summaries in $RESULTS"
}

main "$@"
