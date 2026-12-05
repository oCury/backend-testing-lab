package httpapi_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

func without(body map[string]any, name string) map[string]any {
	copied := withField(body, name, nil)
	delete(copied, name)
	return copied
}

// Behavioral-contract §2 / §5: valid JSON that is not exactly the three well-formed fields is
// 400 VALIDATION_FAILED, before any domain rule, and nothing is created.
func TestCreate_RejectsBodiesThatBreakTheSchemaAsValidationFailed(t *testing.T) {
	cases := map[string]string{
		"an array":                      `[]`,
		"a string":                      `"appointment"`,
		"null":                          `null`,
		"an empty object":               `{}`,
		"missing scheduled_at":          mustJSON(t, without(validBody(), "scheduled_at")),
		"tenant_id in the body":         mustJSON(t, withField(validBody(), "tenant_id", string(apptest.TenantA))),
		"an unknown field":              mustJSON(t, withField(validBody(), "notes", "x")),
		"a field name in another case":  mustJSON(t, withField(without(validBody(), "doctor_id"), "DOCTOR_ID", string(apptest.Doctor1))),
		"doctor_id null":                mustJSON(t, withField(validBody(), "doctor_id", nil)),
		"doctor_id a number":            mustJSON(t, withField(validBody(), "doctor_id", 42)),
		"doctor_id not a UUID":          mustJSON(t, withField(validBody(), "doctor_id", "dr-house")),
		"patient_id with braces":        mustJSON(t, withField(validBody(), "patient_id", "{"+string(apptest.Patient1)+"}")),
		"patient_id as a URN":           mustJSON(t, withField(validBody(), "patient_id", "urn:uuid:"+string(apptest.Patient1))),
		"patient_id without hyphens":    mustJSON(t, withField(validBody(), "patient_id", strings.ReplaceAll(string(apptest.Patient1), "-", ""))),
		"scheduled_at a number":         mustJSON(t, withField(validBody(), "scheduled_at", 1893506400000)),
		"invalid id AND a past instant": mustJSON(t, withField(withField(validBody(), "doctor_id", "x"), "scheduled_at", "2020-01-01T00:00:00Z")),
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})

			response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, body: body, contentType: "application/json"})

			expectError(t, response, http.StatusBadRequest, "VALIDATION_FAILED")
			if got := len(h.notifier.Notifications()); got != 0 {
				t.Fatalf("notifications = %d, want 0", got)
			}
		})
	}
}

// Behavioral-contract §2 timestamp rule 4: only `YYYY-MM-DDTHH:mm:ss[.f{1,3}](Z|±hh:mm)` with a date
// that exists and a valid clock and offset.
func TestCreate_RejectsScheduledAtOutsideTheStrictRFC3339FormatAsValidationFailed(t *testing.T) {
	for _, scheduledAt := range []string{
		"2030-01-15T14:00:00",       // no offset
		"2030-01-15 14:00:00Z",      // space instead of T
		"2030-01-15t14:00:00z",      // lower-case t and z
		"2030-01-15",                // date only
		"2030-02-30T14:00:00Z",      // Feb 30 does not exist
		"2030-01-15T24:00:00Z",      // hour 24
		"2030-01-15T14:00:60Z",      // leap second
		"2030-01-15T14:00:00.0000Z", // more than 3 fractional digits
		"2030-01-15T14:00:00+24:00", // offset beyond ±23:59
		"2030-01-15T14:00:00+0100",  // offset without a colon
		"2030-01-15T14:00:00.Z",     // empty fraction
		" 2030-01-15T14:00:00Z",     // leading space
	} {
		t.Run(scheduledAt, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})

			response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: withField(validBody(), "scheduled_at", scheduledAt)})

			expectError(t, response, http.StatusBadRequest, "VALIDATION_FAILED")
		})
	}
}

// hexDoctorID has letters, so its upper-case form differs from it.
const hexDoctorID = "abcdef01-2345-4678-89ab-cdef01234567"

// Accepted instants are normalized to UTC with milliseconds; upper-case UUIDs are echoed lower-case.
func TestCreate_NormalizesOffsetsAndUpperCaseUUIDs(t *testing.T) {
	cases := []struct{ input, want string }{
		{"2030-01-15T16:00:00+02:00", "2030-01-15T14:00:00.000Z"},
		{"2030-01-15T09:15:00.000-05:00", "2030-01-15T14:15:00.000Z"},
		{"2030-01-15T14:30:00.0Z", "2030-01-15T14:30:00.000Z"},
	}
	for _, tc := range cases {
		t.Run(tc.input, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})
			body := withField(withField(validBody(), "scheduled_at", tc.input), "doctor_id", strings.ToUpper(hexDoctorID))

			response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: body})

			if response.Code != http.StatusCreated {
				t.Fatalf("status = %d, want 201; body %s", response.Code, response.Body.String())
			}
			got := decodeAppointment(t, response)
			if got.ScheduledAt != tc.want || got.DoctorID != hexDoctorID {
				t.Fatalf("data = %+v, want scheduled_at %s and a lower-case doctor_id", got, tc.want)
			}
		})
	}
}

// A fraction is a decimal fraction: ".5" is 500 ms, which is off the slot grid (not 5 ms, not ignored).
func TestCreate_ReadsAFractionAsADecimalFraction(t *testing.T) {
	h := newHarness(t, harnessOptions{})

	response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: withField(validBody(), "scheduled_at", "2030-01-15T14:00:00.5Z")})

	expectError(t, response, http.StatusBadRequest, "SCHEDULED_AT_NOT_ALIGNED")
}
