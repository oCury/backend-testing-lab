package httpapi

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

// rfc3339Pattern is the wire format of behavioral-contract §2: `YYYY-MM-DDTHH:mm:ss[.f{1,3}](Z|±hh:mm)`,
// upper-case T and Z, an explicit offset, at most millisecond precision. time.Parse(time.RFC3339, …)
// alone accepts more (lower-case t/z, nine fraction digits), so the pattern runs first.
var rfc3339Pattern = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$`)

const (
	maxHour        = 23
	maxMinute      = 59
	maxSecond      = 59
	fractionDigits = 3
	secondsPerHour = 3600
	secondsPerMin  = 60
	// The output format `YYYY-…Z` has a four-digit year: the UTC instant must stay in these years (§2 rule 5).
	minUTCYear = 0
	maxUTCYear = 9999
)

// dateTimeFields are the numbers of a string that matched rfc3339Pattern.
type dateTimeFields struct {
	year, month, day, hour, minute, second, millisecond int
	offsetSeconds                                       int
	offsetHour, offsetMinute                            int
}

// ParseRFC3339 parses a strict RFC 3339 instant and returns it in UTC. The calendar date must exist (no
// Feb 30), hour ≤ 23, minute and second ≤ 59 (no leap second), offset at most ±23:59, and a fraction
// is a decimal fraction (".5" is 500 ms).
func ParseRFC3339(text string) (time.Time, bool) {
	fields, ok := matchDateTime(text)
	if !ok || !hasValidClockAndOffset(fields) {
		return time.Time{}, false
	}
	zone := time.FixedZone("", fields.offsetSeconds)
	instant := time.Date(fields.year, time.Month(fields.month), fields.day,
		fields.hour, fields.minute, fields.second, fields.millisecond*int(time.Millisecond), zone)
	// time.Date normalizes Feb 30 to Mar 2: a changed field means the date does not exist.
	if instant.Month() != time.Month(fields.month) || instant.Day() != fields.day {
		return time.Time{}, false
	}
	utc := instant.UTC()
	if utc.Year() < minUTCYear || utc.Year() > maxUTCYear {
		return time.Time{}, false
	}
	return utc, true
}

func matchDateTime(text string) (dateTimeFields, bool) {
	match := rfc3339Pattern.FindStringSubmatch(text)
	if match == nil {
		return dateTimeFields{}, false
	}
	number := func(index int) int {
		value, _ := strconv.Atoi(match[index]) // the pattern guarantees digits; "" (no offset) is 0
		return value
	}
	fields := dateTimeFields{
		year: number(1), month: number(2), day: number(3),
		hour: number(4), minute: number(5), second: number(6),
		offsetHour: number(9), offsetMinute: number(10),
	}
	fields.millisecond, _ = strconv.Atoi(padFraction(match[7]))
	fields.offsetSeconds = fields.offsetHour*secondsPerHour + fields.offsetMinute*secondsPerMin
	if match[8] == "-" {
		fields.offsetSeconds = -fields.offsetSeconds
	}
	return fields, true
}

// padFraction turns 1–3 fraction digits into milliseconds: "5" → "500", "05" → "050".
func padFraction(digits string) string {
	return digits + strings.Repeat("0", fractionDigits-len(digits))
}

func hasValidClockAndOffset(fields dateTimeFields) bool {
	return fields.hour <= maxHour && fields.minute <= maxMinute && fields.second <= maxSecond &&
		fields.offsetHour <= maxHour && fields.offsetMinute <= maxMinute
}
