//go:build integration

package server_test

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

const (
	unknownID   = "99999999-9999-4999-8999-999999999999"
	completedID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
)

// Behavioral-contract §5 over the real stack (FIXED_NOW is 2030-01-15T13:00:00Z), mirroring the Node
// E2E error catalogue: status, code in the failure envelope, and no row changes.
func TestE2E_ErrorCatalogue(t *testing.T) {
	valid := slot("2030-01-15T14:00:00Z")
	asA := func(r request) request { r.token = tokenA; return r }
	cases := []struct {
		name, method, path string
		req                request
		status             int
		code               string
	}{
		{"no token", http.MethodPost, "/appointments", request{json: valid}, 401, "UNAUTHENTICATED"},
		{"unknown token", http.MethodGet, "/appointments/" + unknownID, request{token: "nope"}, 401, "UNAUTHENTICATED"},
		{"invalid JSON", http.MethodPost, "/appointments", asA(request{raw: `{"doctor_id":`, contentType: "application/json"}), 400, "MALFORMED_REQUEST"},
		{"not JSON (text/plain)", http.MethodPost, "/appointments", asA(request{raw: mustMarshal(t, valid), contentType: "text/plain"}), 400, "MALFORMED_REQUEST"},
		{"missing body", http.MethodPost, "/appointments", asA(request{}), 400, "MALFORMED_REQUEST"},
		{"missing scheduled_at", http.MethodPost, "/appointments", asA(request{json: map[string]any{"doctor_id": string(apptest.Doctor1), "patient_id": string(apptest.Patient1)}}), 400, "VALIDATION_FAILED"},
		{"malformed doctor_id", http.MethodPost, "/appointments", asA(request{json: with(valid, "doctor_id", "dr-house")}), 400, "VALIDATION_FAILED"},
		{"tenant_id in the body", http.MethodPost, "/appointments", asA(request{json: with(valid, "tenant_id", string(apptest.TenantA))}), 400, "VALIDATION_FAILED"},
		{"scheduled_at without offset", http.MethodPost, "/appointments", asA(request{json: with(valid, "scheduled_at", "2030-01-15T14:00:00")}), 400, "VALIDATION_FAILED"},
		{"malformed path id", http.MethodGet, "/appointments/123", asA(request{}), 400, "VALIDATION_FAILED"},
		{"malformed doctor id", http.MethodGet, "/doctors/abc/appointments", asA(request{}), 400, "VALIDATION_FAILED"},
		{"scheduled_at equal to FIXED_NOW", http.MethodPost, "/appointments", asA(request{json: with(valid, "scheduled_at", fixedNow)}), 400, "SCHEDULED_AT_NOT_IN_FUTURE"},
		{"scheduled_at off the grid", http.MethodPost, "/appointments", asA(request{json: with(valid, "scheduled_at", "2030-01-15T14:07:00Z")}), 400, "SCHEDULED_AT_NOT_ALIGNED"},
		{"unknown id", http.MethodGet, "/appointments/" + unknownID, asA(request{}), 404, "APPOINTMENT_NOT_FOUND"},
		{"cancel unknown id", http.MethodPost, "/appointments/" + unknownID + "/cancel", asA(request{}), 404, "APPOINTMENT_NOT_FOUND"},
		{"cancel a completed appointment", http.MethodPost, "/appointments/" + completedID + "/cancel", asA(request{}), 409, "INVALID_STATE_TRANSITION"},
	}
	e := newE2E(t)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e.reset(t)
			e.insertCompleted(t)
			before := e.rowsAsJSON(t)

			got := e.call(t, tc.method, tc.path, tc.req)

			expectError(t, got, tc.status, tc.code)
			if after := e.rowsAsJSON(t); !slices.Equal(after, before) {
				t.Fatalf("rows changed:\n%v\n%v", before, after)
			}
		})
	}
}

func TestE2E_SlotUnavailable_TheSecondBookingIs409AndLeaksNoDatabaseDetail(t *testing.T) {
	e := newE2E(t)
	book := func() response {
		return e.call(t, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T14:00:00Z")})
	}
	first := book()

	second := book()

	if first.status != http.StatusCreated {
		t.Fatalf("first = %d %s", first.status, first.body)
	}
	expectError(t, second, http.StatusConflict, "SLOT_UNAVAILABLE")
	for _, leak := range []string{"unique_active_appointment", "23505", "duplicate key"} {
		if strings.Contains(second.body, leak) {
			t.Fatalf("body %s leaks %q", second.body, leak)
		}
	}
	if rows := e.rowsAsJSON(t); len(rows) != 1 {
		t.Fatalf("rows = %d, want 1", len(rows))
	}
}

// insertCompleted adds the completed fixture row: appointments become completed only outside this API.
func (e *e2eServer) insertCompleted(t *testing.T) {
	t.Helper()
	_, err := e.pool.Exec(t.Context(),
		"INSERT INTO appointments (id, tenant_id, doctor_id, patient_id, scheduled_at, status) VALUES ($1, $2, $3, $4, '2030-01-15T10:00:00Z', 'completed')",
		completedID, string(apptest.TenantA), string(apptest.Doctor1), string(apptest.Patient1))
	if err != nil {
		t.Fatalf("insert completed: %v", err)
	}
}

func (e *e2eServer) reset(t *testing.T) {
	t.Helper()
	if _, err := e.pool.Exec(t.Context(), "TRUNCATE appointments"); err != nil {
		t.Fatalf("truncate: %v", err)
	}
}

func with(body map[string]any, name string, value any) map[string]any {
	copied := make(map[string]any, len(body)+1)
	for key, existing := range body {
		copied[key] = existing
	}
	copied[name] = value
	return copied
}
