import { describe, expect, it } from 'vitest';
import { FixedClock, SystemClock } from '../../../src/infrastructure/clocks.ts';

describe('clocks', () => {
  it('SystemClock reads the wall clock', () => {
    const before = Date.now();

    const now = new SystemClock().now().getTime();

    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('FixedClock always answers the same instant, as a fresh Date each time', () => {
    const clock = new FixedClock(new Date('2030-01-15T13:00:00.000Z'));
    const first = clock.now();
    first.setUTCFullYear(1999);

    expect(clock.now().toISOString()).toBe('2030-01-15T13:00:00.000Z');
  });
});
