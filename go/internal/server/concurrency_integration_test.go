//go:build integration

package server_test

import (
	"errors"
	"net/http"
	"sync"
	"testing"

	"github.com/andrecury/backend-testing-lab/go/internal/application/apptest"
)

const concurrentRequests = 10

// BR3 / behavioral-contract §7 at the public boundary: N clients race for one slot over real HTTP. The
// naive variant (a start barrier, no lock coordination); the guarantee itself is proven by the
// barrier-coordinated integration test in internal/infrastructure/postgres.
func TestE2E_ConcurrentPOSTsForOneSlot_ExactlyOne201(t *testing.T) {
	e := newE2E(t)
	start := make(chan struct{})
	responses := make([]response, concurrentRequests)
	errs := make([]error, concurrentRequests)
	var wg sync.WaitGroup
	for i := range responses {
		wg.Go(func() {
			<-start
			responses[i], errs[i] = callURL(t, e.baseURL, http.MethodPost, "/appointments", request{token: tokenA, json: slot("2030-01-15T14:00:00Z")})
		})
	}

	close(start)
	wg.Wait()

	if err := errors.Join(errs...); err != nil {
		t.Fatalf("requests failed: %v", err)
	}

	var winners []string
	for _, r := range responses {
		if r.status == http.StatusCreated {
			winners = append(winners, decode[appointmentData](t, r).Data.ID)
			continue
		}
		expectError(t, r, http.StatusConflict, "SLOT_UNAVAILABLE")
	}
	if len(winners) != 1 {
		t.Fatalf("201 responses = %d, want exactly 1", len(winners))
	}
	if rows := e.storedRows(t); len(rows) != 1 || rows[0].id != winners[0] {
		t.Fatalf("rows = %+v, want only the winner %s", rows, winners[0])
	}
	if confirmations := e.notified(apptest.KindConfirmation); len(confirmations) != 1 || len(e.notifier.Notifications()) != 1 {
		t.Fatalf("notifications = %+v, want exactly one confirmation", e.notifier.Notifications())
	}
}
