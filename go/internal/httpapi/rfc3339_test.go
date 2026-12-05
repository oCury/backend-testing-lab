package httpapi_test

import (
	"testing"
	"time"

	"github.com/andrecury/backend-testing-lab/go/internal/httpapi"
)

func TestParseRFC3339_ReadsFractionsAsDecimalFractionsAndAppliesTheOffset(t *testing.T) {
	cases := map[string]time.Time{
		"2030-01-15T14:00:00.5Z":        time.Date(2030, 1, 15, 14, 0, 0, 500*int(time.Millisecond), time.UTC),
		"2030-01-15T14:00:00.05Z":       time.Date(2030, 1, 15, 14, 0, 0, 50*int(time.Millisecond), time.UTC),
		"2030-01-15T14:00:00.123+01:30": time.Date(2030, 1, 15, 12, 30, 0, 123*int(time.Millisecond), time.UTC),
		"2030-01-15T00:00:00-23:59":     time.Date(2030, 1, 15, 23, 59, 0, 0, time.UTC),
		"2032-02-29T10:00:00Z":          time.Date(2032, 2, 29, 10, 0, 0, 0, time.UTC),
	}
	for input, want := range cases {
		got, ok := httpapi.ParseRFC3339(input)
		if !ok || !got.Equal(want) || got.Location() != time.UTC {
			t.Errorf("ParseRFC3339(%q) = %v, %v; want %v in UTC", input, got, ok, want)
		}
	}
}

func TestParseRFC3339_RejectsDatesThatDoNotExist(t *testing.T) {
	for _, input := range []string{"2030-02-29T10:00:00Z", "2030-13-01T10:00:00Z", "2030-00-10T10:00:00Z", "2030-04-31T10:00:00Z", "2030-01-00T10:00:00Z"} {
		if got, ok := httpapi.ParseRFC3339(input); ok {
			t.Errorf("ParseRFC3339(%q) = %v, want rejected", input, got)
		}
	}
}

// Behavioral-contract §2 timestamp rule 5: the output format has a four-digit year, so the UTC instant
// must stay in the years 0000–9999.
func TestParseRFC3339_AcceptsInstantsWhoseUTCYearHasFourDigits(t *testing.T) {
	cases := map[string]time.Time{
		"9999-12-31T23:59:59.999Z":  time.Date(9999, 12, 31, 23, 59, 59, 999*int(time.Millisecond), time.UTC),
		"9999-12-31T22:45:00-01:00": time.Date(9999, 12, 31, 23, 45, 0, 0, time.UTC),
		"0000-01-01T00:00:00Z":      time.Date(0, 1, 1, 0, 0, 0, 0, time.UTC),
		"0000-01-01T01:00:00+01:00": time.Date(0, 1, 1, 0, 0, 0, 0, time.UTC),
	}
	for input, want := range cases {
		got, ok := httpapi.ParseRFC3339(input)
		if !ok || !got.Equal(want) {
			t.Errorf("ParseRFC3339(%q) = %v, %v; want %v", input, got, ok, want)
		}
	}
}

func TestParseRFC3339_RejectsInstantsWhoseUTCYearIsOutside0000To9999(t *testing.T) {
	for _, input := range []string{"9999-12-31T23:30:00-23:45", "9999-12-31T23:59:59.999-00:01", "0000-01-01T00:00:00+00:01"} {
		if got, ok := httpapi.ParseRFC3339(input); ok {
			t.Errorf("ParseRFC3339(%q) = %v, want rejected", input, got)
		}
	}
}
