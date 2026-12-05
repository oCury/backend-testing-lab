// Pure summarizer for perf/results: k6 summary exports + run.sh side files → table rows.

const NUMBER_PATTERN = /^-?\d+(\.\d+)?$/;

export function parseRunEnv(text) {
  const entries = text
    .split('\n')
    .filter((line) => line.includes('='))
    .map((line) => {
      const separator = line.indexOf('=');
      const value = line.slice(separator + 1).trim();
      return [line.slice(0, separator).trim(), NUMBER_PATTERN.test(value) ? Number(value) : value];
    });
  return Object.fromEntries(entries);
}

const countOf = (summary, metric) => summary.metrics[metric]?.count ?? 0;

function percentiles(trend) {
  return { p50: trend.med, p95: trend['p(95)'], p99: trend['p(99)'] };
}

export function summaryRow({ measured, env }) {
  const seconds = env.k6_real_s;
  return {
    target: env.target,
    workload: env.workload,
    rps: measured.metrics.http_reqs.rate,
    requests: measured.metrics.http_reqs.count,
    latencyMs: percentiles(measured.metrics.http_req_duration),
    bookings: countOf(measured, 'bookings_created'),
    bookingsPerSecond: measured.metrics.bookings_created?.rate ?? 0,
    expectedConflicts: countOf(measured, 'expected_conflicts'),
    cancellations: countOf(measured, 'cancellations'),
    unexpectedErrors: countOf(measured, 'unexpected_errors'),
    serverCores: env.server_cpu_s / seconds,
    dbCores: env.db_cpu_s / seconds,
    k6Cores: (env.k6_user_s + env.k6_sys_s) / seconds,
  };
}

const bothRuns = ({ measured, warmup }, metric) => countOf(measured, metric) + countOf(warmup, metric);

// Cross-checks k6's client-side counts against the rows PostgreSQL holds after the run.
function databaseProblems(run) {
  const { env } = run;
  const scheduledRows = env.rows_scheduled ?? 0;
  const cancelledRows = env.rows_cancelled ?? 0;
  if (env.workload === 'distinct-slots') {
    const bookings = bothRuns(run, 'bookings_created');
    return scheduledRows === bookings
      ? []
      : [`database has ${scheduledRows} scheduled rows, but k6 counted ${bookings} bookings (warm-up + measured)`];
  }
  const cancellations = bothRuns(run, 'cancellations');
  const uncancelled = bothRuns(run, 'bookings_created') - cancellations;
  return [
    ...(scheduledRows === uncancelled ? [] : [`database has ${scheduledRows} scheduled rows, but k6 counted ${uncancelled} bookings left uncancelled`]),
    ...(cancelledRows === cancellations ? [] : [`database has ${cancelledRows} cancelled rows, but k6 counted ${cancellations} cancellations (warm-up + measured)`]),
  ];
}

export function integrityProblems(run) {
  const { measured, env } = run;
  const unexpected = countOf(measured, 'unexpected_errors');
  return [
    ...databaseProblems(run),
    ...(unexpected === 0 ? [] : [`${unexpected} unexpected errors in the measured run`]),
    ...(env.k6_exit === 0 ? [] : [`k6 exited ${env.k6_exit}`]),
    ...(env.server_error_lines === 0 ? [] : [`${env.server_error_lines} error lines in the server log`]),
  ];
}

const round2 = (value) => Math.round(value * 100) / 100;
const maxOrNull = (values) => (values.length === 0 ? null : Math.max(...values));

// Sampler rows (header first): elapsed_s, db_cpu_pct, db_conn_active, db_conn_idle, db_lock_waits,
// db_wait_events ("Type:Event=count;…" over the active backends of that sample).
const sampleLines = (tsv) => tsv.split('\n').slice(1).filter((line) => line.trim() !== '').map((line) => line.split('\t'));

export function sampleStats(tsv) {
  const rows = sampleLines(tsv).map((fields) => fields.slice(0, 5).map(Number));
  const cpu = rows.map((row) => row[1]);
  return {
    samples: rows.length,
    dbCpuPctMean: rows.length === 0 ? null : round2(cpu.reduce((sum, value) => sum + value, 0) / rows.length),
    dbCpuPctMax: maxOrNull(cpu),
    maxActive: maxOrNull(rows.map((row) => row[2])),
    maxLockWaits: maxOrNull(rows.map((row) => row[4])),
  };
}

const fixed = (digits) => (value) => (value === null || value === undefined ? '—' : value.toFixed(digits));
const one = fixed(1);
const two = fixed(2);
const whole = fixed(0);

function trendCell(summary, metric) {
  const trend = summary.metrics[metric];
  return trend ? `${two(trend.med)} / ${two(trend['p(95)'])} / ${two(trend['p(99)'])}` : '—';
}

const TOP_WAIT_EVENTS = 4;
const line = (cells) => `| ${cells.join(' | ')} |`;

function table(header, rows) {
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

function resultsLine(row) {
  const { p50, p95, p99 } = row.latencyMs;
  return [row.target, row.workload, one(row.rps), `${two(p50)} / ${two(p95)} / ${two(p99)}`,
    `${row.bookings} (${one(row.bookingsPerSecond)}/s)`, row.expectedConflicts, row.cancellations, row.unexpectedErrors];
}

function resourcesLine(run, row) {
  const stats = sampleStats(run.samples);
  const problems = integrityProblems(run);
  return [row.target, row.workload, two(row.serverCores), two(row.dbCores), two(row.k6Cores),
    `${whole(stats.dbCpuPctMean)} / ${whole(stats.dbCpuPctMax)}`, stats.maxActive ?? '—', stats.maxLockWaits ?? '—',
    run.env.db_sessions ?? '—', problems.length === 0 ? 'OK' : problems.join('; ')];
}

export function renderMarkdown(runs) {
  const rows = runs.map((run) => summaryRow(run));
  return [
    '### Throughput, latency and outcomes (measured run)',
    table(['Server', 'Workload', 'RPS (all requests)', 'p50 / p95 / p99 ms (all requests)', 'Successful bookings',
      'Expected conflicts (409)', 'Cancellations (200)', 'Unexpected errors'], rows.map(resultsLine)),
    '### Latency by outcome, p50 / p95 / p99 ms',
    table(['Server', 'Workload', 'create → 201', 'create → 409', 'cancel → 200'], runs.map((run, index) =>
      [rows[index].target, rows[index].workload, trendCell(run.measured, 'create_201_duration'),
        trendCell(run.measured, 'create_409_duration'), trendCell(run.measured, 'cancel_200_duration')])),
    '### Resources and integrity',
    table(['Server', 'Workload', 'Server CPU (cores, avg)', 'DB CPU (cores, avg)', 'k6 CPU (cores, avg)',
      'DB CPU % mean / max (sampled)', 'Max active DB conns', 'Max lock waits', 'DB sessions opened', 'Integrity'],
    runs.map((run, index) => resourcesLine(run, rows[index]))),
    '### What active PostgreSQL backends were waiting on (sampled)',
    table(['Server', 'Workload', 'Samples', `Top ${TOP_WAIT_EVENTS} wait events (summed backend count)`], runs.map((run, index) =>
      [rows[index].target, rows[index].workload, sampleStats(run.samples).samples,
        topWaitEvents(run.samples, TOP_WAIT_EVENTS).map(({ event, count }) => `${event} ${count}`).join(', ') || '—'])),
  ].join('\n\n');
}


export function topWaitEvents(tsv, limit) {
  const totals = new Map();
  for (const [, , , , , events = ''] of sampleLines(tsv)) {
    for (const entry of events.split(';').filter((item) => item.includes('='))) {
      const [event, count] = entry.split('=');
      totals.set(event, (totals.get(event) ?? 0) + Number(count));
    }
  }
  return [...totals.entries()]
    .map(([event, count]) => ({ event, count }))
    .sort((a, b) => b.count - a.count || a.event.localeCompare(b.event))
    .slice(0, limit);
}
