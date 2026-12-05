//go:build integration

package server_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
	"github.com/andrecury/backend-testing-lab/go/internal/infrastructure/postgres/pgtest"
)

// ADR-0010 at the public boundary: the database disappears under a running server. It answers 500
// INTERNAL_ERROR without driver details, logs them, and keeps serving.
func TestE2E_DatabaseLoss_Is500WithoutLeaksAndTheServerKeepsServing(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), pgtest.StartTimeout)
	defer cancel()
	own, err := pgtest.Start(ctx) // its own container: this test stops it
	if err != nil {
		t.Fatalf("pgtest.Start: %v", err)
	}
	t.Cleanup(func() { _ = own.Terminate() }) // a no-op error once the test has stopped it
	e := startE2E(t, own.URI, nil)            // no row checks here: the database goes away
	listPath := "/doctors/" + string(apptest.Doctor1) + "/appointments"
	if created := e.call(t, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T14:00:00Z")}); created.status != http.StatusCreated {
		t.Fatalf("create = %d %s", created.status, created.body)
	}

	if err := own.Terminate(); err != nil {
		t.Fatalf("terminate: %v", err)
	}
	responses := []response{
		e.call(t, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T15:00:00Z")}),
		e.call(t, http.MethodGet, listPath, request{token: tokenA}),
	}

	for _, r := range responses {
		expectError(t, r, http.StatusInternalServerError, "INTERNAL_ERROR")
		for _, leak := range []string{"5432", "refused", "postgres", "terminat", "connect", "dial"} {
			if strings.Contains(strings.ToLower(r.body), leak) {
				t.Fatalf("body %s leaks %q", r.body, leak)
			}
		}
	}
	logs := e.logs.String()
	if strings.Count(logs, "unexpected error while handling a request") != 2 || !strings.Contains(logs, `"url":"`+listPath+`"`) {
		t.Fatalf("logs = %s, want two unexpected-error entries with their urls", logs)
	}
	stillServing := e.call(t, http.MethodGet, "/appointments/not-a-uuid", request{token: tokenA})
	if stillServing.status != http.StatusBadRequest {
		t.Fatalf("after the outage = %d, want 400 (the process still serves)", stillServing.status)
	}
}
