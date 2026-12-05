package httpapi_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

// Behavioral-contract §2 / §5: a path id that is not a UUID is 400 VALIDATION_FAILED on every route
// that takes one, of any length, and never reaches the repository.
func TestPathIDs_MalformedUUIDsAreValidationFailed(t *testing.T) {
	ids := []string{"123", "not-a-uuid", strings.Repeat("a", 5000), "{" + string(apptest.Doctor1) + "}", strings.ReplaceAll(string(apptest.Doctor1), "-", "")}
	for _, id := range ids {
		for _, route := range []call{
			{method: http.MethodGet, path: "/appointments/" + id},
			{method: http.MethodGet, path: "/doctors/" + id + "/appointments"},
			{method: http.MethodPost, path: cancelPath(id)},
		} {
			t.Run(route.method+" "+route.path[:min(len(route.path), 60)], func(t *testing.T) {
				h := newHarness(t, harnessOptions{repository: apptest.FailingRepository{Err: errDatabaseDown}})
				route.token = tokenA

				expectError(t, h.do(t, route), http.StatusBadRequest, "VALIDATION_FAILED")
			})
		}
	}
}

// An upper-case path id is accepted and answered in the lower-case canonical form.
func TestPathIDs_AcceptsUpperCaseUUIDs(t *testing.T) {
	h := newHarness(t, harnessOptions{})
	stored := seed(t, h, apptest.Overrides{ID: "abcdef01-2345-4678-89ab-cdef01234567"})

	response := h.do(t, call{method: http.MethodGet, path: "/appointments/" + strings.ToUpper(stored.ID), token: tokenA})

	if response.Code != http.StatusOK || decodeAppointment(t, response) != stored {
		t.Fatalf("status = %d, body %s; want 200 with %+v", response.Code, response.Body.String(), stored)
	}
}
