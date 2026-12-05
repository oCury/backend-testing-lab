import { describe, expect, it } from 'vitest';

// M0 scaffold check: proves the unit project runs without Docker. Removed once M1 adds real tests.
describe('test runner', () => {
  it('executes a unit test', () => {
    expect(1 + 1).toBe(2);
  });
});
