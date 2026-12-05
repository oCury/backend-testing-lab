// Unit tests for the pure workload helpers shared by the k6 scripts. Run: `node --test perf/lib/`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFLICT_KEYS, classifyCancel, classifyCreate, conflictTarget, distinctSlot, tenantFor } from './workload.js';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

test('distinctSlot: consecutive iterations get consecutive 15-minute slots', () => {
  const first = Date.parse(distinctSlot('measured', 0));
  const second = Date.parse(distinctSlot('measured', 1));

  assert.equal(second - first, FIFTEEN_MINUTES_MS);
});

test('distinctSlot: the warm-up run never books a slot the measured run will use', () => {
  const lastWarmup = Date.parse(distinctSlot('warmup', 999_999));
  const firstMeasured = Date.parse(distinctSlot('measured', 0));

  assert.ok(lastWarmup < firstMeasured, `${distinctSlot('warmup', 999_999)} must be before ${distinctSlot('measured', 0)}`);
});

test('distinctSlot: refuses an index that would leave its phase window or an unknown phase', () => {
  assert.throws(() => distinctSlot('warmup', 1_100_000), { name: 'RangeError', message: /window/ });
  assert.throws(() => distinctSlot('measured', -1), { name: 'RangeError', message: /window/ });
  assert.throws(() => distinctSlot('measured', 1.5), { name: 'RangeError', message: /window/ });
  assert.throws(() => distinctSlot('soak', 0), { name: 'RangeError', message: /phase/ });
});

test('tenantFor: alternates between two tenants, each with its own token, doctor and patient', () => {
  const picks = [0, 1, 2, 3].map((index) => tenantFor(index));

  assert.deepEqual(picks.map((tenant) => tenant.token), [picks[0].token, picks[1].token, picks[0].token, picks[1].token]);
  assert.notEqual(picks[0].tenantId, picks[1].tenantId);
  assert.notEqual(picks[0].token, picks[1].token);
  assert.notEqual(picks[0].doctorId, picks[1].doctorId);
  assert.match(picks[1].patientId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

test('conflictTarget: many iterations fall on a small fixed set of (tenant, slot) keys across both tenants', () => {
  const targets = Array.from({ length: 10 * CONFLICT_KEYS }, (_, index) => conflictTarget('measured', index));
  const keys = new Set(targets.map((target) => `${target.tenant.tenantId}|${target.scheduledAt}`));
  const tenants = new Set(targets.map((target) => target.tenant.tenantId));

  assert.ok(CONFLICT_KEYS >= 2 && CONFLICT_KEYS <= 16, `CONFLICT_KEYS=${CONFLICT_KEYS} should be a small set`);
  assert.equal(keys.size, CONFLICT_KEYS);
  assert.equal(tenants.size, 2);
  assert.ok(targets.every((target) => Date.parse(target.scheduledAt) % FIFTEEN_MINUTES_MS === 0));
});

test('conflictTarget: warm-up and measured runs contend for different slots', () => {
  const warmup = new Set(Array.from({ length: CONFLICT_KEYS }, (_, index) => conflictTarget('warmup', index).scheduledAt));
  const measured = Array.from({ length: CONFLICT_KEYS }, (_, index) => conflictTarget('measured', index).scheduledAt);

  assert.ok(measured.every((slot) => !warmup.has(slot)));
});

test('classifyCreate: only 201 counts as a booking; 409 SLOT_UNAVAILABLE is expected only where conflicts are', () => {
  const conflictWorkload = { conflictsExpected: true };
  const distinctWorkload = { conflictsExpected: false };

  assert.equal(classifyCreate(201, null, distinctWorkload), 'created');
  assert.equal(classifyCreate(201, null, conflictWorkload), 'created');
  assert.equal(classifyCreate(409, 'SLOT_UNAVAILABLE', conflictWorkload), 'expected_conflict');
  assert.equal(classifyCreate(409, 'SLOT_UNAVAILABLE', distinctWorkload), 'unexpected');
  assert.equal(classifyCreate(409, 'INVALID_STATE_TRANSITION', conflictWorkload), 'unexpected');
  for (const status of [0, 200, 400, 401, 404, 500, 503]) {
    assert.equal(classifyCreate(status, null, conflictWorkload), 'unexpected', `status ${status}`);
  }
});

test('classifyCancel: the booker cancelling its own booking must get 200; anything else is unexpected', () => {
  assert.equal(classifyCancel(200), 'cancelled');
  for (const status of [0, 201, 400, 401, 404, 409, 500]) {
    assert.equal(classifyCancel(status), 'unexpected', `status ${status}`);
  }
});
