// Strict RFC 3339 date-time parser for the wire contract (behavioral-contract §2):
// `YYYY-MM-DDTHH:mm:ss[.s{1,3}](Z|±hh:mm)`. An explicit offset is required, at most millisecond
// precision is accepted, and the calendar date and clock fields must exist (no Feb 30, no hour 24,
// no leap second). `Date.parse` is not used: it accepts offset-less and implementation-defined forms.
const RFC3339_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

const MS_DIGITS = 3;
const MS_PER_MINUTE = 60_000;
const MAX_HOUR = 23;
const MAX_MINUTE = 59;
const MAX_SECOND = 59;
// The output format `YYYY-…Z` has a four-digit year: the UTC instant must stay in these years (§2 rule 5).
const MIN_UTC_YEAR = 0;
const MAX_UTC_YEAR = 9999;

interface DateTimeFields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly millisecond: number;
  readonly offsetSign: number;
  readonly offsetHour: number;
  readonly offsetMinute: number;
}

export function parseRfc3339(text: string): Date | null {
  const fields = matchFields(text);
  if (fields === null || !hasValidClockAndOffset(fields)) {
    return null;
  }
  const local = new Date(0);
  local.setUTCFullYear(fields.year, fields.month - 1, fields.day);
  local.setUTCHours(fields.hour, fields.minute, fields.second, fields.millisecond);
  // Date rolls Feb 30 over to Mar 2: a changed field means the calendar date does not exist.
  if (local.getUTCMonth() !== fields.month - 1 || local.getUTCDate() !== fields.day) {
    return null;
  }
  const offsetMinutes = fields.offsetSign * (fields.offsetHour * 60 + fields.offsetMinute);
  const instant = new Date(local.getTime() - offsetMinutes * MS_PER_MINUTE);
  return hasFourDigitUtcYear(instant) ? instant : null;
}

function hasFourDigitUtcYear(instant: Date): boolean {
  const year = instant.getUTCFullYear();
  return year >= MIN_UTC_YEAR && year <= MAX_UTC_YEAR;
}

function matchFields(text: string): DateTimeFields | null {
  const match = RFC3339_PATTERN.exec(text);
  if (match === null) {
    return null;
  }
  const [, year, month, day, hour, minute, second, fraction, sign, offsetHour, offsetMinute] = match;
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    millisecond: Number((fraction ?? '').padEnd(MS_DIGITS, '0')),
    offsetSign: sign === '-' ? -1 : 1,
    offsetHour: Number(offsetHour ?? 0),
    offsetMinute: Number(offsetMinute ?? 0),
  };
}

function hasValidClockAndOffset(fields: DateTimeFields): boolean {
  return (
    fields.hour <= MAX_HOUR &&
    fields.minute <= MAX_MINUTE &&
    fields.second <= MAX_SECOND &&
    fields.offsetHour <= MAX_HOUR &&
    fields.offsetMinute <= MAX_MINUTE
  );
}
