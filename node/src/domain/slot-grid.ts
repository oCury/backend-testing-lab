// Appointments must start on a fixed slot grid (ADR-0008, decision D1): minutes in {00, 15, 30, 45},
// zero seconds and zero milliseconds, evaluated in UTC.
export const SLOT_MINUTES = 15;

const MILLISECONDS_PER_MINUTE = 60_000;
const SLOT_MILLISECONDS = SLOT_MINUTES * MILLISECONDS_PER_MINUTE;

// The Unix epoch is itself a slot boundary and JavaScript time has no leap seconds, so an instant is
// aligned exactly when its epoch milliseconds are a multiple of the slot length.
export function isAlignedToSlotGrid(instant: Date): boolean {
  return instant.getTime() % SLOT_MILLISECONDS === 0;
}
