// Unit tests for the results summarizer (pure). Run: `node --test perf/lib/`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { integrityProblems, parseRunEnv, renderMarkdown, sampleStats, summaryRow, topWaitEvents } from './summary.js';

const trend = (med, p95, p99) => ({ avg: 0, min: 0, med, 'p(90)': 0, 'p(95)': p95, 'p(99)': p99, max: 0, count: 1 });

function k6Summary({ requests, rps, bookings, conflicts = 0, cancels = 0, unexpected = 0 }) {
  return {
    metrics: {
      http_reqs: { count: requests, rate: rps },
      http_req_duration: trend(1.5, 3.25, 7.125),
      http_req_failed: { passes: 0, fails: requests, value: 0 },
      bookings_created: { count: bookings, rate: bookings / 30 },
      expected_conflicts: { count: conflicts, rate: 0 },
      cancellations: { count: cancels, rate: 0 },
      unexpected_errors: { count: unexpected, rate: 0 },
      create_201_duration: trend(1, 2, 3),
    },
  };
}

test('parseRunEnv: reads key=value lines, numbers as numbers', () => {
  const env = parseRunEnv('target=go\nworkload=conflict-heavy\nserver_cpu_s=12.5\nrows_cancelled=40\n\n');

  assert.deepEqual(env, { target: 'go', workload: 'conflict-heavy', server_cpu_s: 12.5, rows_cancelled: 40 });
});

test('summaryRow: takes throughput, latency percentiles and outcome counts from the measured k6 summary', () => {
  const measured = k6Summary({ requests: 9000, rps: 300, bookings: 600, conflicts: 7800, cancels: 600 });
  const warmup = k6Summary({ requests: 100, rps: 10, bookings: 50, conflicts: 0, cancels: 50 });
  const env = { target: 'node', workload: 'conflict-heavy', vus: 32, duration: '30s', k6_exit: 0, k6_real_s: 30.5,
    server_cpu_s: 30.5, db_cpu_s: 61, k6_user_s: 10, k6_sys_s: 5.25, rows_cancelled: 650, server_error_lines: 0 };

  const row = summaryRow({ measured, warmup, env, samples: [] });

  assert.equal(row.target, 'node');
  assert.equal(row.workload, 'conflict-heavy');
  assert.equal(row.rps, 300);
  assert.equal(row.requests, 9000);
  assert.deepEqual(row.latencyMs, { p50: 1.5, p95: 3.25, p99: 7.125 });
  assert.equal(row.bookings, 600);
  assert.equal(row.expectedConflicts, 7800);
  assert.equal(row.cancellations, 600);
  assert.equal(row.unexpectedErrors, 0);
  assert.equal(row.serverCores, 1);
  assert.equal(row.dbCores, 2);
  assert.equal(row.k6Cores, 0.5);
});

const cleanEnv = { k6_exit: 0, server_error_lines: 0 };

test('integrityProblems: distinct slots — every booking the client counted is one scheduled row', () => {
  const measured = k6Summary({ requests: 1000, rps: 1, bookings: 1000 });
  const warmup = k6Summary({ requests: 200, rps: 1, bookings: 200 });
  const run = (env) => ({ measured, warmup, env: { workload: 'distinct-slots', ...cleanEnv, ...env } });

  assert.deepEqual(integrityProblems(run({ rows_scheduled: 1200 })), []);
  assert.deepEqual(integrityProblems(run({ rows_scheduled: 1199 })), [
    'database has 1199 scheduled rows, but k6 counted 1200 bookings (warm-up + measured)',
  ]);
});

test('integrityProblems: conflict-heavy — every booking was cancelled, so no row stays scheduled', () => {
  const measured = k6Summary({ requests: 5000, rps: 1, bookings: 300, conflicts: 4400, cancels: 300 });
  const warmup = k6Summary({ requests: 900, rps: 1, bookings: 100, conflicts: 700, cancels: 100 });
  const run = (env) => ({ measured, warmup, env: { workload: 'conflict-heavy', ...cleanEnv, ...env } });

  assert.deepEqual(integrityProblems(run({ rows_cancelled: 400 })), []);
  assert.deepEqual(integrityProblems(run({ rows_cancelled: 399, rows_scheduled: 1 })), [
    'database has 1 scheduled rows, but k6 counted 0 bookings left uncancelled',
    'database has 399 cancelled rows, but k6 counted 400 cancellations (warm-up + measured)',
  ]);
});

test('integrityProblems: reports unexpected errors, a failed k6 exit and server error log lines', () => {
  const measured = k6Summary({ requests: 10, rps: 1, bookings: 9, unexpected: 1 });
  const warmup = k6Summary({ requests: 0, rps: 0, bookings: 0 });
  const env = { workload: 'distinct-slots', rows_scheduled: 9, k6_exit: 99, server_error_lines: 2 };

  assert.deepEqual(integrityProblems({ measured, warmup, env }), [
    '1 unexpected errors in the measured run',
    'k6 exited 99',
    '2 error lines in the server log',
  ]);
});

test('sampleStats: mean and peak DB CPU, peak active connections and lock waits from the sampler TSV', () => {
  const tsv = [
    'elapsed_s\tdb_cpu_pct\tdb_conn_active\tdb_conn_idle\tdb_lock_waits',
    '1\t100.5\t4\t6\t0',
    '3\t300.5\t10\t0\t3',
    '5\t200\t7\t3\t1',
    '',
  ].join('\n');

  assert.deepEqual(sampleStats(tsv), { samples: 3, dbCpuPctMean: 200.33, dbCpuPctMax: 300.5, maxActive: 10, maxLockWaits: 3 });
});

test('sampleStats: no sample rows gives nulls, not zeros', () => {
  assert.deepEqual(sampleStats('elapsed_s\tdb_cpu_pct\tdb_conn_active\tdb_conn_idle\tdb_lock_waits\n'), {
    samples: 0, dbCpuPctMean: null, dbCpuPctMax: null, maxActive: null, maxLockWaits: null,
  });
});

test('renderMarkdown: one results line per run with RPS, p50/p95/p99, outcome counts and the integrity verdict', () => {
  const measured = k6Summary({ requests: 9000, rps: 300, bookings: 600, conflicts: 7800, cancels: 600 });
  const warmup = k6Summary({ requests: 100, rps: 10, bookings: 50, cancels: 50 });
  const env = { target: 'go', workload: 'conflict-heavy', vus: 32, duration: '30s', k6_exit: 0, k6_real_s: 30,
    server_cpu_s: 30, db_cpu_s: 60, k6_user_s: 10, k6_sys_s: 5, rows_cancelled: 650, server_error_lines: 0, db_sessions: 12 };
  const samples = 'elapsed_s\tdb_cpu_pct\tdb_conn_active\tdb_conn_idle\tdb_lock_waits\tdb_wait_events\n1\t150\t10\t0\t4\tIO:WalSync=3;Lock:transactionid=4\n';

  const markdown = renderMarkdown([{ measured, warmup, env, samples }]);

  assert.match(markdown, /\| go \| conflict-heavy \| 300\.0 \| 1\.50 \/ 3\.25 \/ 7\.13 \| 600 \(20\.0\/s\) \| 7800 \| 600 \| 0 \|/);
  assert.match(markdown, /\| go \| conflict-heavy \| 1\.00 \| 2\.00 \| 0\.50 \| 150 \/ 150 \| 10 \| 4 \| 12 \| OK \|/);
  assert.match(markdown, /\| go \| conflict-heavy \| 1 \| Lock:transactionid 4, IO:WalSync 3 \|/);
});

test('topWaitEvents: sums each wait event over all samples and lists the most frequent first', () => {
  const tsv = [
    'elapsed_s\tdb_cpu_pct\tdb_conn_active\tdb_conn_idle\tdb_lock_waits\tdb_wait_events',
    '1\t100\t4\t6\t0\tIO:WalSync=3;Client:ClientRead=1',
    '3\t100\t4\t6\t0\t',
    '5\t100\t4\t6\t0\tIO:WalSync=2;LWLock:WALWrite=4;Client:ClientRead=1;Activity:x=1',
    '',
  ].join('\n');

  assert.deepEqual(topWaitEvents(tsv, 3), [
    { event: 'IO:WalSync', count: 5 },
    { event: 'LWLock:WALWrite', count: 4 },
    { event: 'Client:ClientRead', count: 2 },
  ]);
});
