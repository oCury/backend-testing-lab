// Workload 2 (FR10): conflict-heavy. All VUs race for CONFLICT_KEYS (tenant, doctor, slot) keys.
// 201 → the booker cancels at once (200 expected), which frees the slot so the race goes on;
// 409 SLOT_UNAVAILABLE is the expected loser's answer and is counted apart from unexpected errors.
import exec from 'k6/execution';
import {
  PHASE,
  appointmentIdOf,
  cancelAppointment,
  createAppointment,
  recordCancel,
  recordCreate,
  workloadOptions,
} from './lib/k6-common.js';
import { conflictTarget } from './lib/workload.js';

export const options = workloadOptions();

export default function raceForASlot() {
  const target = conflictTarget(PHASE, exec.scenario.iterationInTest);
  const response = createAppointment(target.tenant, target.scheduledAt, [201, 409]);
  const outcome = recordCreate(response, { conflictsExpected: true });
  if (outcome === 'created') {
    recordCancel(cancelAppointment(target.tenant, appointmentIdOf(response)));
  }
}
