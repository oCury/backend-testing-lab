// Workload 1 (FR10): distinct slots. Every iteration books a (tenant, doctor, slot) key no other
// iteration uses, on the 15-minute grid, decades in the future. Only 201 is expected; a 409 here
// would mean the workload repeated a slot, so it counts as unexpected.
import exec from 'k6/execution';
import { PHASE, createAppointment, recordCreate, workloadOptions } from './lib/k6-common.js';
import { distinctSlot, tenantFor } from './lib/workload.js';

export const options = workloadOptions();

export default function bookDistinctSlot() {
  const index = exec.scenario.iterationInTest;
  const response = createAppointment(tenantFor(index), distinctSlot(PHASE, index), [201]);
  recordCreate(response, { conflictsExpected: false });
}
