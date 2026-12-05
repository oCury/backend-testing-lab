import type { Clock } from '../application/ports.ts';

// Production clock.
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

// Stub clock: always answers the same instant. Used by tests and by the server in test mode
// (FIXED_NOW), so time-dependent rules are deterministic end to end.
export class FixedClock implements Clock {
  readonly #nowMs: number;

  constructor(now: Date) {
    this.#nowMs = now.getTime();
  }

  now(): Date {
    return new Date(this.#nowMs);
  }
}
