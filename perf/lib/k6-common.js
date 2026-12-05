// k6-side helpers shared by both workloads: options, custom metrics, requests and outcome recording.
// Outcome rules live in workload.js (pure, unit-tested with `node --test perf/lib/`).
import { check } from 'k6';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import { classifyCancel, classifyCreate } from './workload.js';

const DEFAULT_VUS = 32;
const DEFAULT_DURATION = '30s';
const GRACEFUL_STOP = '10s';
const MAX_REPORTS_PER_VU = 3;
const BODY_EXCERPT_CHARS = 200;

export const BASE_URL = requiredEnv('BASE_URL');
export const PHASE = __ENV.PHASE || 'measured';

const bookingsCreated = new Counter('bookings_created');
const expectedConflicts = new Counter('expected_conflicts');
const cancellations = new Counter('cancellations');
const unexpectedErrors = new Counter('unexpected_errors');
const createdDuration = new Trend('create_201_duration', true);
const conflictDuration = new Trend('create_409_duration', true);
const cancelDuration = new Trend('cancel_200_duration', true);

let reportsLeft = MAX_REPORTS_PER_VU; // per VU: every VU has its own JS runtime

function requiredEnv(name) {
  const value = __ENV[name];
  if (!value) {
    throw new Error(`${name} is required (run through perf/run.sh, or pass -e ${name}=...)`);
  }
  return value;
}

// Closed model: VUS virtual users loop without think time for DURATION. Same settings for every
// server; the run fails (exit 99) if a single unexpected response is seen.
export function workloadOptions() {
  return {
    scenarios: {
      [PHASE]: {
        executor: 'constant-vus',
        vus: Number(__ENV.VUS || DEFAULT_VUS),
        duration: __ENV.DURATION || DEFAULT_DURATION,
        gracefulStop: GRACEFUL_STOP,
      },
    },
    thresholds: { unexpected_errors: ['count==0'] },
    summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  };
}

function authHeaders(tenant) {
  return { Authorization: `Bearer ${tenant.token}`, 'Content-Type': 'application/json' };
}

export function createAppointment(tenant, scheduledAt, expectedStatuses) {
  const body = JSON.stringify({ doctor_id: tenant.doctorId, patient_id: tenant.patientId, scheduled_at: scheduledAt });
  return http.post(`${BASE_URL}/appointments`, body, {
    headers: authHeaders(tenant),
    tags: { name: 'POST /appointments' },
    responseCallback: http.expectedStatuses(...expectedStatuses),
  });
}

export function cancelAppointment(tenant, appointmentId) {
  return http.post(`${BASE_URL}/appointments/${appointmentId}/cancel`, null, {
    headers: { Authorization: `Bearer ${tenant.token}` },
    tags: { name: 'POST /appointments/:id/cancel' },
    responseCallback: http.expectedStatuses(200),
  });
}

function jsonField(response, path) {
  try {
    return response.json(path) ?? null;
  } catch {
    return null; // not JSON (e.g. a network error): the status alone classifies it
  }
}

export function appointmentIdOf(response) {
  return jsonField(response, 'data.id');
}

function reportUnexpected(what, response) {
  unexpectedErrors.add(1);
  if (reportsLeft > 0) {
    reportsLeft -= 1;
    const excerpt = String(response.body ?? '').slice(0, BODY_EXCERPT_CHARS);
    console.error(`unexpected ${what}: status=${response.status} error=${response.error || '-'} body=${excerpt}`);
  }
}

export function recordCreate(response, { conflictsExpected }) {
  const outcome = classifyCreate(response.status, jsonField(response, 'error.code'), { conflictsExpected });
  bookingsCreated.add(outcome === 'created' ? 1 : 0);
  expectedConflicts.add(outcome === 'expected_conflict' ? 1 : 0);
  unexpectedErrors.add(0); // keeps the threshold's metric present even when nothing goes wrong
  if (outcome === 'created') createdDuration.add(response.timings.duration);
  if (outcome === 'expected_conflict') conflictDuration.add(response.timings.duration);
  if (outcome === 'unexpected') reportUnexpected('create response', response);
  check(response, { 'create: booked or an expected conflict': () => outcome !== 'unexpected' });
  return outcome;
}

export function recordCancel(response) {
  const outcome = classifyCancel(response.status);
  cancellations.add(outcome === 'cancelled' ? 1 : 0);
  if (outcome === 'cancelled') cancelDuration.add(response.timings.duration);
  if (outcome === 'unexpected') reportUnexpected('cancel response', response);
  check(response, { 'cancel: 200': () => outcome === 'cancelled' });
  return outcome;
}
