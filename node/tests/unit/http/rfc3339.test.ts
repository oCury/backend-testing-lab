import { describe, expect, it } from 'vitest';
import { parseRfc3339 } from '../../../src/http/rfc3339.ts';

describe('parseRfc3339', () => {
  it.each([
    ['2030-01-15T14:00:00.5Z', '2030-01-15T14:00:00.500Z'],
    ['2030-01-15T14:00:00.05Z', '2030-01-15T14:00:00.050Z'],
    ['2030-01-15T14:00:00.123+01:30', '2030-01-15T12:30:00.123Z'],
    ['2028-02-29T00:00:00Z', '2028-02-29T00:00:00.000Z'],
    ['0050-01-01T00:00:00Z', '0050-01-01T00:00:00.000Z'],
  ])('reads %s as the instant %s (fraction digits are tenths, hundredths, thousandths)', (text, expected) => {
    expect(parseRfc3339(text)?.toISOString()).toBe(expected);
  });

  it.each(['2029-02-29T00:00:00Z', '2030-04-31T00:00:00Z', '2030-13-01T00:00:00Z', '2030-01-15T14:60:00Z', '2030-01-15T14:00:60Z', '2030-01-15T14:00:00+01:60'])(
    'rejects the non-existent %s',
    (text) => {
      expect(parseRfc3339(text)).toBeNull();
    },
  );
});
