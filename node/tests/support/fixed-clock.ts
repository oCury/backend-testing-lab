import type { Clock } from '../../src/application/ports.ts';

// Stub: always answers the same instant, so time-dependent rules are deterministic.
export class FixedClock implements Clock {
  readonly #nowMs: number;

  constructor(now: Date) {
    this.#nowMs = now.getTime();
  }

  now(): Date {
    return new Date(this.#nowMs);
  }
}
