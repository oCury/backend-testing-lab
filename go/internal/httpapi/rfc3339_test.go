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
