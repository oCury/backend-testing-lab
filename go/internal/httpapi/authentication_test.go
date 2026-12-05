package httpapi_test

import (
	"context"
	"net/http"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

// ADR-0003 / behavioral-contract §1: an unresolvable identity is 401 on every endpoint, before
// anything else (even an unparseable body), and nothing is persisted or notified.
func TestAuthentication_UnresolvableIdentityIs401OnEveryEndpoint(t *testing.T) {
	headers := map[string]string{
		"no header":              "",
		"unknown token":          "Bearer nope",
		"other scheme":           "Basic " + tokenA,
		"no space":               "Bearer" + tokenA,
		"two spaces":             "Bearer  " + tokenA,
		"text after the token":   "Bearer " + tokenA + " extra",
		"empty token":            "Bearer ",
		"token without a scheme": tokenA,
	}
	endpoints := []call{
		{method: http.MethodPost, path: "/appointments", body: "{not json", contentType: "text/plain"},
		{method: http.MethodGet, path: "/appointments/" + string(apptest.NewID())},
		{method: http.MethodGet, path: "/appointments/not-a-uuid"},
		{method: http.MethodGet, path: "/doctors/" + string(apptest.Doctor1) + "/appointments"},
		{method: http.MethodPost, path: "/appointments/" + string(apptest.NewID()) + "/cancel"},
	}
	for name, authorization := range headers {
		for _, endpoint := range endpoints {
			t.Run(name+" "+endpoint.method+" "+endpoint.path, func(t *testing.T) {
				h := newHarness(t, harnessOptions{})
				endpoint.header = map[string]string{"Authorization": authorization}

				response := h.do(t, endpoint)

				expectError(t, response, http.StatusUnauthorized, "UNAUTHENTICATED")
				listed, _ := h.repo.ListScheduledForDoctor(context.Background(), apptest.TenantA, apptest.Doctor1)
				if len(listed) != 0 || len(h.notifier.Notifications()) != 0 {
					t.Fatalf("persisted %d, notified %d; want nothing", len(listed), len(h.notifier.Notifications()))
				}
			})
		}
	}
}

// The scheme is case-insensitive (RFC 9110 §11.1); the token is not.
func TestAuthentication_AcceptsTheBearerSchemeInAnyCase(t *testing.T) {
	for _, scheme := range []string{"Bearer", "bearer", "BEARER"} {
		t.Run(scheme, func(t *testing.T) {
			h := newHarness(t, harnessOptions{})

			response := h.do(t, call{
				method: http.MethodPost,
				path:   "/appointments",
				json:   validBody(),
				header: map[string]string{"Authorization": scheme + " " + tokenA},
			})

			if response.Code != http.StatusCreated {
				t.Fatalf("status = %d, want 201; body %s", response.Code, response.Body.String())
			}
		})
	}
}
