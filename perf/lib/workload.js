// Pure workload helpers shared by the k6 scripts (no k6 imports, so Node can unit-test them).

export const SLOT_MS = 15 * 60 * 1000;

// Each phase books from its own window far in the future, so a measured run never meets a slot
// that its warm-up run already took. 30 years hold ~1.05 million 15-minute slots.
const PHASE_BASE_MS = Object.freeze({
  warmup: Date.UTC(2040, 0, 1),
  measured: Date.UTC(2070, 0, 1),
});

export const SLOTS_PER_PHASE = 1_000_000;

export function distinctSlot(phase, index) {
  if (!Object.hasOwn(PHASE_BASE_MS, phase)) {
    throw new RangeError(`unknown phase "${phase}" (expected warmup or measured)`);
  }
  if (!Number.isInteger(index) || index < 0 || index >= SLOTS_PER_PHASE) {
    throw new RangeError(`iteration ${index} is outside the ${SLOTS_PER_PHASE}-slot window of phase ${phase}`);
  }
  return new Date(PHASE_BASE_MS[phase] + index * SLOT_MS).toISOString();
}

// Synthetic tenants for APP_ENV=test. The tokens are opaque test tokens, not secrets: run.sh passes
// the same table to the server as TEST_AUTH_TOKENS.
export const TENANTS = Object.freeze([
  Object.freeze({
    token: 'perf-token-a',
    tenantId: '0a000000-0000-4000-8000-000000000001',
    doctorId: '0d000000-0000-4000-8000-00000000000a',
    patientId: '0e000000-0000-4000-8000-00000000000a',
  }),
  Object.freeze({
    token: 'perf-token-b',
    tenantId: '0b000000-0000-4000-8000-000000000002',
    doctorId: '0d000000-0000-4000-8000-00000000000b',
    patientId: '0e000000-0000-4000-8000-00000000000b',
  }),
]);

export function tenantFor(index) {
  return TENANTS[index % TENANTS.length];
}

// Conflict-heavy workload: every iteration lands on one of CONFLICT_KEYS (tenant, doctor, slot)
// keys (2 slots per tenant), so with 32 VUs about 8 race for each slot at any moment. A first try
// with 8 keys and 8 VUs gave one VU per key and almost no 409s (39 of 11 086 creates).
export const CONFLICT_KEYS = 4;

export function conflictTarget(phase, index) {
  const key = index % CONFLICT_KEYS;
  return { tenant: tenantFor(key), scheduledAt: distinctSlot(phase, Math.floor(key / TENANTS.length)) };
}

const HTTP_CREATED = 201;
const HTTP_CONFLICT = 409;
const SLOT_UNAVAILABLE = 'SLOT_UNAVAILABLE';

// 'created' | 'expected_conflict' | 'unexpected'. Status 0 is k6's network-level failure.
export function classifyCreate(status, errorCode, { conflictsExpected }) {
  if (status === HTTP_CREATED) {
    return 'created';
  }
  const isSlotConflict = status === HTTP_CONFLICT && errorCode === SLOT_UNAVAILABLE;
  return isSlotConflict && conflictsExpected ? 'expected_conflict' : 'unexpected';
}

const HTTP_OK = 200;

// 'cancelled' | 'unexpected'. Only the VU that booked the slot cancels it, so 200 is the only answer.
export function classifyCancel(status) {
  return status === HTTP_OK ? 'cancelled' : 'unexpected';
}
