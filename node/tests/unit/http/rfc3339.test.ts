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

  // §2 timestamp rule 5: the output format has a four-digit year, so the UTC instant must stay in 0000–9999.
  it.each([
    ['9999-12-31T23:59:59.999Z', '9999-12-31T23:59:59.999Z'],
    ['9999-12-31T22:45:00-01:00', '9999-12-31T23:45:00.000Z'],
    ['0000-01-01T00:00:00Z', '0000-01-01T00:00:00.000Z'],
    ['0000-01-01T01:00:00+01:00', '0000-01-01T00:00:00.000Z'],
  ])('accepts %s, whose UTC instant %s still has a four-digit year', (text, expected) => {
    expect(parseRfc3339(text)?.toISOString()).toBe(expected);
  });

  it.each(['9999-12-31T23:30:00-23:45', '9999-12-31T23:59:59.999-00:01', '0000-01-01T00:00:00+00:01'])(
    'rejects %s: its UTC instant falls outside the years 0000–9999',
    (text) => {
      expect(parseRfc3339(text)).toBeNull();
    },
  );
});
