package httpapi_test

import (
	"net/http"
	"testing"
)

// ADR-0010: domain errors reach the client through one table, as a status and a stable code, and a
// rejected create requests no confirmation.
func TestCreate_MapsDomainRuleViolationsToTheirCodes(t *testing.T) {
	cases := []struct {
		name        string
		scheduledAt string
		status      int
		code        string
	}{
		{"equal to now (BR2)", "2030-01-15T13:00:00Z", http.StatusBadRequest, "SCHEDULED_AT_NOT_IN_FUTURE"},
		{"in the past", "2030-01-15T12:45:00Z", http.StatusBadRequest, "SCHEDULED_AT_NOT_IN_FUTURE"},
		{"off the grid (D1)", "2030-01-15T14:07:00Z", http.StatusBadRequest, "SCHEDULED_AT_NOT_ALIGNED"},
		{"past AND off the grid: the future rule is reported first", "2030-01-15T12:07:00Z", http.StatusBadRequest, "SCHEDULED_AT_NOT_IN_FUTURE"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})

			response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: withField(validBody(), "scheduled_at", tc.scheduledAt)})

			expectError(t, response, tc.status, tc.code)
			if got := len(h.notifier.Notifications()); got != 0 {
				t.Fatalf("notifications = %d, want 0", got)
			}
		})
	}
}

// BR3 at the boundary: the second booking of an occupied slot is 409 SLOT_UNAVAILABLE.
func TestCreate_AnswersAnOccupiedSlotWith409(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	first := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: validBody()})

	second := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: validBody()})

	if first.Code != http.StatusCreated {
		t.Fatalf("first booking = %d, want 201", first.Code)
	}
	expectError(t, second, http.StatusConflict, "SLOT_UNAVAILABLE")
	if got := len(h.notifier.Notifications()); got != 1 {
		t.Fatalf("notifications = %d, want only the first booking's confirmation", got)
	}
}

// BR4 at the boundary: another tenant may book the same doctor and slot.
func TestCreate_LetsAnotherTenantBookTheSameDoctorAndSlot(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenA, json: validBody()})

	response := h.do(t, call{method: http.MethodPost, path: "/appointments", token: tokenB, json: validBody()})

	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201; body %s", response.Code, response.Body.String())
	}
}
